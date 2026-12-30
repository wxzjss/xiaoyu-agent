// 道具与购买记录的数据访问层。页面只调用这里的方法，不直接拼 SQL 或请求。
//
// 价格与 productId 的唯一来源是云数据库的 `goods` 表：一行是一个道具版本，
// 用 `effective_from` / `effective_until` 表达这一版什么时候可售。
// 页面不自己算价格、不猜 productId，也不把价格写进代码。
//
// 换价不走原地改：已发布的小程序里，旧页面仍会按旧价下单，微信侧登记价一变就
// 报 -15013。正确做法是新建一个道具版本，把生效区间排好，旧版本到期、新版本接管。
// 具体操作见 cloud-service 的 references/mini-program/virtual-payment.md「改价」。

const { cloud } = require('./cloud');

const PRICE_FALLBACK = '--';

function formatPrice(cents) {
    const value = Number(cents);
    if (!isFinite(value) || value < 0) {
        return PRICE_FALLBACK;
    }
    return '¥' + (value / 100).toFixed(2);
}

function firstChar(text) {
    const value = typeof text === 'string' ? text.trim() : '';
    if (!value) {
        return '道';
    }
    return Array.from(value)[0];
}

// 生效区间判断：左闭右开，`effective_until` 为空表示长期有效。
//
// 数据库的 RLS 也会挡住未生效的行；这里再判断一次，是为了让页面在 RLS 尚未配置
// 或本地时间略快时也不把还没生效的版本摆出来给用户点。
function isOnSale(row, now) {
    const from = Date.parse(row && row.effective_from);
    if (!isFinite(from) || from > now) {
        return false;
    }
    if (!row.effective_until) {
        return true;
    }
    const until = Date.parse(row.effective_until);
    // 解析失败按不可售处理：宁可少展示一档，也不把可能已过期的版本留给用户点。
    return isFinite(until) && until > now;
}

// 读取当前在售的道具（公开可读）。
async function fetchProps() {
    try {
        const result = await cloud.database
            .from('goods')
            .select(
                'id, sku, name, description, price_cents, product_id, badge, sort_order, effective_from, effective_until',
            )
            .eq('status', 'published')
            .order('sort_order', { ascending: true });

        if (result.error) {
            return { data: null, error: { message: result.error.message || '读取道具失败' } };
        }

        const now = Date.now();
        const rows = Array.isArray(result.data) ? result.data : [];
        const props = rows.filter(function (row) {
            return isOnSale(row, now);
        }).map(function (row) {
            const priceCents = Number(row.price_cents);
            return {
                id: row.id,
                sku: row.sku || '',
                name: row.name || '未命名道具',
                description: row.description || '',
                priceCents: isFinite(priceCents) ? priceCents : 0,
                priceText: formatPrice(priceCents),
                productId: row.product_id || '',
                badge: row.badge || '',
                initial: firstChar(row.name),
                // 只代表「这一版指向了一个微信道具」。没有 productId 一定买不到；
                // 有 productId 仍可能命中 -15010（未发布）或 -15018（审核不通过）。
                published: Boolean(row.product_id),
            };
        });

        return { data: props, error: null };
    } catch (error) {
        return { data: null, error: { message: '网络异常，读取道具失败' } };
    }
}

// 支付返回后先记一条「待确认」的购买记录。
//
// 微信要求发货以服务端收到的发货推送为准（推送丢失时用查单兜底），客户端回调
// 不作为发货依据。所以这里只落 pending，等支付服务端确认后由服务端把它改成
// paid；页面在拿到 paid 之前不能提示「购买成功」。
//
// 价格用数据库里的 price_cents，不用调用方传的值，避免两边不一致。
// goods_id 指向具体的道具版本行；版本行插入后不改价，所以这笔订单永远能查回
// 下单时的 productId 与价格。
async function createOrder(params) {
    try {
        const result = await cloud.database.from('goods_orders').insert({
            goods_id: params.goods.id,
            goods_name: params.goods.name,
            price_cents: params.goods.priceCents,
            out_trade_no: params.outTradeNo,
            status: 'pending',
        });
        if (result.error) {
            return { error: { message: result.error.message || '保存购买记录失败' } };
        }
        return { error: null };
    } catch (error) {
        return { error: { message: '网络异常，购买记录未保存' } };
    }
}

// 查一笔订单在服务端的最新状态：pending 待确认，paid 已发货。
//
// 表里没有这笔单时按 pending 对待——刚插入的记录可能还没同步过来，不能当成失败。
async function fetchOrderStatus(outTradeNo) {
    try {
        const result = await cloud.database
            .from('goods_orders')
            .select('status')
            .eq('out_trade_no', outTradeNo);

        if (result.error) {
            return { status: 'pending', error: { message: result.error.message || '查询订单状态失败' } };
        }
        const rows = Array.isArray(result.data) ? result.data : [];
        const status = rows.length ? String(rows[0].status || 'pending') : 'pending';
        return { status: status, error: null };
    } catch (error) {
        return { status: 'pending', error: { message: '网络异常，订单状态未知' } };
    }
}

module.exports = {
    fetchProps,
    createOrder,
    fetchOrderStatus,
    formatPrice,
    firstChar,
    isOnSale,
};
