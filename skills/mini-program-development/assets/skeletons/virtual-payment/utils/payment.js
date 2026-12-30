// 微信虚拟支付调用封装。
//
// 调用顺序：wx.login 取一次性 code → 云端 sign 签名 → 整体透传拉起收银台。
// 密钥、openId、paySig 都由云端注入，客户端不接触，也不要自行拼装签名字段。
//
// 支付成功回调只代表用户在收银台完成了付款，不代表已发货：微信要求服务端以
// 「发货推送」为准，推送丢失时用查单兜底。调用方拿到这里的返回后只能展示
// 「支付已提交」，购买结果要等服务端确认（见 goods.js 的订单状态）。
//
// 这里把「失败之后该做什么」按类归好：调用方只按 error.code 决定提示与是否可重试，
// 不再自己判断微信错误码——那样每个页面都会漏掉一类。

const { cloud } = require('./cloud');

const TRADE_NO_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const TRADE_NO_PREFIX = 'T';

/**
 * 商户订单号：8-32 位、不能以 _ 开头、不能复用，必须每次下单重新生成。
 *
 * 微信允许数字、大小写字母和 _-|*@；这里只取大写字母与数字，是为了让单号在
 * 日志、客诉、对账里不出现需要转义的字符，不是微信的要求。
 */
function createOutTradeNo() {
    const stamp = Date.now().toString(36).toUpperCase();
    let suffix = '';
    for (let i = 0; i < 6; i += 1) {
        suffix += TRADE_NO_CHARS.charAt(Math.floor(Math.random() * TRADE_NO_CHARS.length));
    }
    return TRADE_NO_PREFIX + stamp + suffix;
}

function wxLoginCode() {
    return new Promise(function (resolve, reject) {
        wx.login({
            success: function (result) {
                if (result && result.code) {
                    resolve(result.code);
                    return;
                }
                reject(paymentError('微信登录状态失效，请重试', 'LOGIN_FAILED', true));
            },
            fail: function () {
                reject(paymentError('微信登录状态失效，请重试', 'LOGIN_FAILED', true));
            },
        });
    });
}

/**
 * @param message 给用户看的一句话，不含错误码裸值
 * @param code    调用方据此分支
 * @param retryable 稍后重试是否可能成功；false 表示重试无用，必须改变条件
 */
function paymentError(message, code, retryable) {
    const error = new Error(message);
    error.code = code;
    error.retryable = retryable === true;
    // 微信原始返回（errCode / errMsg）挂到 cause 上，只用于排查，不参与展示。
    error.withCause = function (raw) {
        if (raw) {
            error.cause = raw;
        }
        return error;
    };
    return error;
}

// 微信端错误码 → 给用户的话术与是否可重试。
//
// 归类的依据是「用户自己能不能解决」，不是错误码编号：
//   - 等待类：微信侧还在生效/同步，等着就会好，可以提示稍后再试
//   - 配置与资质类：价格不一致、未发布、环境不符、商户受限、审核不通过，
//     用户做什么都没用，话术只说「暂时无法购买」，原因交给开发者和商家
//
// 文案面向购买者，不写「道具」「productId」「env」这类实现术语，也不把用户
// 引去微信商户平台——那里没有他能操作的东西。
const WECHAT_ERRORS = {
    // 请求结构、签名、单号类：重试不会变好，要改代码或换单号。
    '-15001': { code: 'REQUEST_INVALID', message: '支付参数有误，暂时无法购买', retryable: false },
    '-15016': { code: 'REQUEST_INVALID', message: '支付参数有误，暂时无法购买', retryable: false },
    '-15002': { code: 'TRADE_NO_REUSED', message: '支付没有完成，请重新发起', retryable: false },
    '-15005': { code: 'SIGNATURE_INVALID', message: '支付校验失败，暂时无法购买', retryable: false },
    '-15006': { code: 'SIGNATURE_INVALID', message: '支付校验失败，暂时无法购买', retryable: false },
    // 登录态过期、微信侧系统错误、下单失败导致关单：换新单号或重新登录可以再试。
    '-15007': { code: 'SESSION_EXPIRED', message: '登录状态已过期，请重试', retryable: true },
    '-15003': { code: 'SYSTEM_ERROR', message: '支付没有完成，请稍后重试', retryable: true },
    '-15012': { code: 'MASTER_FAILED', message: '支付没有完成，请稍后重试', retryable: true },
    '-2': { code: 'PAYMENT_CANCELLED', message: '已取消支付', retryable: false },
    '-15013': { code: 'PRICE_MISMATCH', message: '道具价格与微信侧不一致，暂时无法购买', retryable: false },
    // 微信对 -15014 的错误码说明是「约 10 分钟生效」；文案不写死分钟数，
    // 因为同一段窗口里还可能命中下面的刚创建延迟（微信没说多久）。
    '-15014': { code: 'GOODS_NOT_EFFECTIVE', message: '道具刚发布，微信侧还在生效，请稍后再试', retryable: true },
    // 微信只说明「道具刚创建」，没有给时长；不当风控处理，提示等待即可。
    COIN_OR_PRODUCT_ID_CREATED_IN_RECENTLY: {
        code: 'GOODS_NOT_EFFECTIVE',
        message: '道具刚发布，微信侧正在同步，请稍后再试',
        retryable: true,
    },
    '-15009': { code: 'TOKEN_NOT_PUBLISHED', message: '代币还没在微信侧发布，暂时无法支付', retryable: false },
    '-15010': { code: 'GOODS_NOT_PUBLISHED', message: '道具还没在微信侧发布，暂时无法购买', retryable: false },
    '-15011': { code: 'ENV_MISMATCH', message: '支付配置有误，暂时无法购买', retryable: false },
    '-4': { code: 'RISK_BLOCKED', message: '当前操作被风控拦截，暂时无法购买', retryable: false },
    '-15017': { code: 'MERCHANT_RESTRICTED', message: '商户收款功能受限，暂时无法购买', retryable: false },
    '-15018': { code: 'GOODS_AUDIT_FAILED', message: '道具未通过微信审核，暂时无法购买', retryable: false },
    '-15019': { code: 'MERCHANT_RESTRICTED', message: '商户收款功能受限，暂时无法购买', retryable: false },
    '-15020': { code: 'TOO_FREQUENT', message: '操作过于频繁，请稍后再试', retryable: true },
    '-15021': { code: 'RATE_LIMITED', message: '当前小程序交易受限，暂时无法购买', retryable: false },
};

// errMsg 兜底匹配用：长键优先，避免 '-2'、'-4' 这类短码抢先命中别的错误串。
const ERR_MSG_KEYS = Object.keys(WECHAT_ERRORS)
    .sort(function (a, b) { return b.length - a.length; });

// iOS 端支付走 Apple 支付，前置项在小程序后台，微信没有查询接口，端上只能按
// 失败表现兜底：缺简称或没开苹果 IAP 时，微信只给参数类错误，用户看到的是一句
// 「参数异常」，据此做不了任何操作。这两项又只有开发者能改，购买者自助不了，
// 所以界面文案保持简短，配置步骤打到控制台给开发者。
const IOS_PRECONDITION_HINT = '[virtual-payment] iOS 端支付走 Apple 支付，需先在小程序后台满足两项前置：'
    + '1)「账号设置 → 基本信息」配置小程序简称；'
    + '2)「虚拟支付 → 基本配置」开启「是否启用苹果 IAP 支付」。'
    + 'Apple 支付不支持沙箱，env 必须为 0（本模板固定为 0）。';

// errMsg 里的参数类文案：微信在 errCode 缺失时用中文短语，基础库的英文兜底
// 会给 "invalid parameter" 这类写法，两种都要认。匹配前统一转小写。
const PARAM_FAILURE_ERRMSG_PATTERNS = ['参数', 'parameter'];

function isIOSDevice() {
    try {
        const info = typeof wx.getDeviceInfo === 'function'
            ? wx.getDeviceInfo()
            : wx.getSystemInfoSync();
        return String((info && info.platform) || '').toLowerCase() === 'ios';
    } catch (error) {
        return false;
    }
}

/**
 * 判断一次失败是否属于「参数类」。
 *
 * 已知错误码以码为准：价格不一致、签名失败、道具未发布这些原因各有自己的话术，
 * 不能被 errMsg 里的字眼盖成 iOS 前置问题。只有码缺失或码不在表里时，才退回按
 * errMsg 文案判断，避免把未识别的失败一律说成前置缺失。
 */
function looksLikeParamFailure(errorCode, errCode, errMsg) {
    if (errorCode === 'REQUEST_INVALID') {
        return true;
    }
    if (Object.prototype.hasOwnProperty.call(WECHAT_ERRORS, errCode)) {
        return false;
    }
    const text = String(errMsg || '').toLowerCase();
    return PARAM_FAILURE_ERRMSG_PATTERNS.some(function (pattern) {
        return text.indexOf(pattern) >= 0;
    });
}

/**
 * 把端上失败翻译成调用方能分支的错误。
 *
 * 微信的 fail 回调带 { errCode, errMsg }：已知数字码按 errCode 精确匹配。
 * 部分错误（如 COIN_OR_PRODUCT_ID_CREATED_IN_RECENTLY）是字符串码，可能只出现在
 * errMsg 里，所以在数字码未命中时再按 errMsg 匹配一次。
 *
 * 兜底话术不直接把 errMsg 抛给用户：它是英文短语，用户看不懂。原始值挂在
 * error.cause 上，报障时能从控制台拿到。
 *
 * 表里没有的码按不可重试处理：微信的错误码里参数、签名、单号类占了多数，
 * 把它们当瞬态错误引导用户重试，只会让用户反复拉起收银台。
 */
function translateWechatError(cause) {
    const errCode = cause && cause.errCode !== undefined ? String(cause.errCode) : '';
    const errMsg = (cause && cause.errMsg) || '';
    const known = WECHAT_ERRORS[errCode];
    if (known) {
        return paymentError(known.message, known.code, known.retryable).withCause(cause);
    }
    for (let i = 0; i < ERR_MSG_KEYS.length; i += 1) {
        if (errMsg.indexOf(ERR_MSG_KEYS[i]) >= 0) {
            const matched = WECHAT_ERRORS[ERR_MSG_KEYS[i]];
            return paymentError(matched.message, matched.code, matched.retryable).withCause(cause);
        }
    }
    return paymentError('支付没有完成，请稍后重试', 'PAY_FAILED', false).withCause(cause);
}

/**
 * 在错误码翻译之上补一层设备判定：iOS 上确认属于参数类的失败，按 Apple 支付前置解释。
 *
 * 只改 iOS；参数类判定本身也收窄（见 looksLikeParamFailure）：已知错误码一律以码为准，
 * errMsg 只在码缺失或未知时兜底，中英文都认。
 */
function normalizeWechatError(cause) {
    const error = translateWechatError(cause);
    const errCode = cause && cause.errCode !== undefined ? String(cause.errCode) : '';
    const errMsg = (cause && cause.errMsg) || '';
    if (!isIOSDevice() || !looksLikeParamFailure(error.code, errCode, errMsg)) {
        return error;
    }
    if (typeof console !== 'undefined' && console.warn) {
        console.warn(IOS_PRECONDITION_HINT);
    }
    return paymentError('当前设备暂不支持购买，请联系开发者开启 iOS 支付', 'IOS_PRECONDITION', false)
        .withCause(cause);
}

/**
 * 拉起支付。成功返回 { outTradeNo }，失败抛 paymentError。
 *
 * @param goods { productId, priceCents } —— 两者都取自 goods 表当前在售版本
 *              （即 fetchProps 的返回值），priceCents 必须与微信侧登记价一致（单位分），
 *              不一致会报 -15013。
 */
async function requestVirtualPayment(goods) {
    if (!goods || !goods.productId) {
        throw paymentError('这个道具还没在微信侧发布，暂时不能购买', 'GOODS_NOT_PUBLISHED', false);
    }
    if (typeof wx.requestVirtualPayment !== 'function') {
        throw paymentError('当前环境不支持支付，请在手机微信里体验', 'PAYMENT_UNAVAILABLE', false);
    }

    const outTradeNo = createOutTradeNo();
    const code = await wxLoginCode();

    const signResult = await cloud.wechatVirtualPayment.sign({
        code: code,
        productId: goods.productId,
        goodsPrice: goods.priceCents,
        buyQuantity: 1,
        outTradeNo: outTradeNo,
        env: 0,
    });

    if (signResult.error) {
        // 支付签名要求当前会话本身是微信登录态：服务端要拿会话里的 openid 与 wx.login 的 code
        // 比对，signature 也要用这个用户的 session_key 计算。邮箱、手机号、WorkBuddy 账号登录
        // 的会话没有 openid，会被服务端按未认证拒绝——重试无用，必须换回微信登录。
        const signError = signResult.error;
        if (signError.kind === 'unauthenticated' || signError.status === 401) {
            throw paymentError('支付需要微信登录，请用微信登录后再试', 'WECHAT_LOGIN_REQUIRED', false);
        }
        throw paymentError(signError.message || '支付下单失败，请稍后重试', 'SIGN_FAILED', true);
    }
    if (!signResult.data) {
        throw paymentError('支付下单返回为空，请稍后重试', 'SIGN_FAILED', true);
    }

    try {
        // 签名结果整体透传，不要拆字段重组，否则收银台会报签名错误。
        await cloud.wechatVirtualPayment.requestVirtualPayment(signResult.data);
    } catch (error) {
        throw normalizeWechatError(error && error.cause ? error.cause : {});
    }

    return { outTradeNo: outTradeNo };
}

module.exports = {
    requestVirtualPayment,
    createOutTradeNo,
    paymentError,
};
