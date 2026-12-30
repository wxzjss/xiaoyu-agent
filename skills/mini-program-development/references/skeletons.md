# 页面骨架

骨架位于 `assets/skeletons/`，每个骨架由 `pages/<page>/` 页面文件和必要的 `utils/` 文件组成，不含 `app.json`、`project.config.json`。

## 选用

| 需求核心页面 | 骨架 |
|---|---|
| 一组条目，可新增、编辑、删除（待办、记账、打卡、通讯录） | `list-crud` |
| 填写信息后提交，再告知结果（报名、反馈、预约、信息登记） | `form-result` |
| 个人中心：头像昵称加功能入口列表（我的、设置、关于） | `profile` |
| 道具/虚拟商品商店：列表 + 购买，走微信虚拟支付 | `virtual-payment` |

需求只有部分结构相同，取相同的部分。需求核心页面不在上表，按 [原生工程约束](native-project.md) 直接实现。工程里已有同类页面，修改已有页面。

## list-crud

文件：

- `pages/item-list/item-list.{wxml,wxss,js,json}`
- `utils/item-store.js`

页面内容：列表、右下角新增按钮、底部弹层表单（新增与编辑共用，含必填标题和可选备注）、删除二次确认、loading / empty / error（带重试）三态。

数据层 `createLocalItemStore({ storageKey })` 返回 `list`、`create`、`update`、`remove`。四个方法都返回 `{ data, error }`，不会 reject。

| 情形 | error |
|---|---|
| `update`、`remove` 命中 0 条 | `NOT_FOUND_OR_FORBIDDEN` |
| id 无效 | `INVALID_ID` |
| 没有可写字段 | `INVALID_PAYLOAD` |
| 存储读写异常 | `CLIENT_EXCEPTION` |

页面只调用这四个方法，不直接访问本地存储。方法签名和返回结构与 `cloud-service` 的 `miniprogram-data-access.js` 中 `createTableAccess` 返回的对象一致，数据上云时把页面里的 store 换成该对象，页面代码不变，步骤见 [小程序接入云数据](cloud-upgrade.md)。

按需求替换：字段、列表项展示文案、`storageKey`、页面标题。

## form-result

文件：

- `pages/submit-form/submit-form.{wxml,wxss,js,json}`
- `pages/submit-result/submit-result.{wxml,wxss,js,json}`

表单页：姓名（必填）、联系方式（必填）、说明（可选）。校验失败时在表单顶部给出原因并标出具体出错字段，提交中按钮禁用并显示 loading，成功后 `wx.redirectTo` 到结果页，失败留在原页并显示错误。

提交逻辑在页面方法 `submit(values)` 中，其中的替换点当前模拟成功，没有任何网络请求。替换为真实保存逻辑之前，提交结果不代表数据已保存到服务器。

结果页：按 query 的 `status` 显示成功或失败，非法值按失败处理，提供返回首页（`wx.reLaunch` 到 `/pages/index/index`）和继续提交两个入口。

按需求替换：字段与校验规则、结果页文案、返回首页的目标路径。

## profile

文件：

- `pages/profile/profile.{wxml,wxss,js,json}`

页面内容：顶部标题、头像与昵称简介卡片、分组功能入口列表。头像为昵称首字（按字符取，兼容 emoji），昵称为空时显示 `?`，昵称和简介为空时分别显示「未设置昵称」和默认简介文案。

资料来源在 `loadProfile()` 中，替换点当前返回空资料，没有任何网络请求和登录逻辑。页面不含头像昵称授权和 `wx.login`。

入口由 `data.menuGroups` 驱动，每组含 `key` 和 `items`，每个入口含 `key`、`text`、`path`。`handleMenuTap` 的行为：

| 情形 | 行为 |
|---|---|
| `path` 为空 | toast「该功能暂未接入」 |
| `path` 非空 | `wx.navigateTo`，失败时 toast「页面暂未开放」 |

按需求替换：`loadProfile()` 的资料来源、`menuGroups` 的入口与目标页面路径、页面标题。目标页面不存在时保留空 `path` 或补建对应页面。

## virtual-payment

文件：

- `pages/goods-store/goods-store.{wxml,wxss,js,json}`
- `utils/payment.js`
- `utils/goods.js`

前提：工程已接入云服务，`utils/cloud.js` 导出了初始化好的 `{ cloud }`（骨架的 `utils/payment.js` 与 `utils/goods.js` 按 `require('./cloud')` 引用它）；`goods` 表由平台预置（一行一个道具版本，按生效区间取当前在售）。`goods_orders` 平台不预置：订单字段随发货方式而变，按下面「按需求替换」里的字段要求自建，至少含 `out_trade_no` / `status` / `goods_id` / `price_cents`。

页面内容：道具列表（名称、价格、描述）、购买按钮、loading / empty / error（带重试）/ list 四态。列表只展示当前在售的版本：查询按 `status = 'published'`，再按 `effective_from` / `effective_until` 过滤，未生效或已过期的版本不会进入列表，页面不需要额外的生效期置灰。没有 `productId` 的行显示「暂不可购买」。

**支付调用只经过 `utils/payment.js`。** `requestVirtualPayment({ productId, priceCents })` 返回 `{ outTradeNo }`，失败抛带 `code` 与 `retryable` 的错误；页面按 `code` 决定提示，不自己判断微信错误码：

| error.code | 含义 | retryable |
|---|---|---|
| `PAYMENT_CANCELLED` | 用户取消，可自己再点 | 否 |
| `WECHAT_LOGIN_REQUIRED` | 会话不是微信登录态，服务端拒绝签名；重试无用，要引导用户改用微信登录 | 否 |
| `REQUEST_INVALID` / `SIGNATURE_INVALID` / `TRADE_NO_REUSED` | 请求参数、签名或单号有问题（`-15001` / `-15016` / `-15005` / `-15006` / `-15002`），多为代码缺陷 | 否 |
| `IOS_PRECONDITION` | iOS 上命中参数类失败：缺小程序简称或没开苹果 IAP 支付，界面提示「请联系开发者开启 iOS 支付」，配置步骤打到控制台 | 否 |
| `SESSION_EXPIRED` / `SYSTEM_ERROR` / `MASTER_FAILED` | 登录态过期或微信侧系统错误（`-15007` / `-15003` / `-15012`），换新单号或重新登录可再试 | 是 |
| `GOODS_NOT_EFFECTIVE` | 刚发布，微信侧还在生效或同步（`-15014` / `COIN_OR_PRODUCT_ID_CREATED_IN_RECENTLY`） | 是 |
| `PRICE_MISMATCH` | 价格与微信侧不一致（`-15013`），需开发者核对价格 | 否 |
| `GOODS_NOT_PUBLISHED` | 无 `productId` 或道具未发布（`-15010`） | 否 |
| `TOKEN_NOT_PUBLISHED` | 代币未发布（`-15009`，道具直购不会命中） | 否 |
| `ENV_MISMATCH` | 支付环境配置有误（`-15011`），现网只能 `env: 0` | 否 |
| `GOODS_AUDIT_FAILED` | 道具未通过微信审核（`-15018`） | 否 |
| `MERCHANT_RESTRICTED` | 商户收款功能受限（`-15017` / `-15019`） | 否 |
| `RISK_BLOCKED` | 微信风控拦截（`-4`） | 否 |
| `TOO_FREQUENT` / `RATE_LIMITED` | 频率限制（`-15020` / `-15021`） | 是 / 否 |
| `PAY_FAILED` | 未识别的错误码，按不可重试处理 | 否 |

`retryable=false` 时不引导用户重试。给用户的话术只说「暂时无法购买」，不写「去微信商户平台」。

**支付要求微信登录态**：`sign` 会用当前会话的 openid 与 `wx.login` 的 code 比对，`signature` 也用该用户的 `session_key` 计算。邮箱、手机号、WorkBuddy 账号登录的会话没有 openid，服务端返回未认证，端上映射为 `WECHAT_LOGIN_REQUIRED`。业务若同时提供多种登录方式，支付入口要引导用户先改用微信登录，不要把这条例映射成「登录过期，请重试」。

**iOS 是另一套前置**：`wx.requestVirtualPayment` 在 iOS 上走 Apple 支付，需要小程序后台配置过简称、并开启「是否启用苹果 IAP 支付」，缺任意一项时微信只返回参数类错误，界面上就是一句「参数异常」。这两项没有查询接口，平台侧查不到，`inspect` 的 `openConditions` 也不覆盖，所以模板在 iOS 命中参数类失败时给 `IOS_PRECONDITION`：界面提示联系开发者，控制台 `console.warn` 打出两项配置入口。判定口径：已知错误码一律以码为准（价格、签名、未发布各有话术，不会被盖成前置问题），只有 errCode 缺失或不在错误码表里时，才按 errMsg 里的「参数」或 `parameter` 兜底识别。前置说明详见 cloud-service 的 `references/mini-program/virtual-payment.md`。

**iOS 的两个落地细节**：定价要对照 Apple 支付的单笔最低金额门槛（按 cloud-service 的 `references/mini-program/official-facts.md` 核对，不凭印象），低于门槛的道具在 iOS 上付不了而 Android 正常；退款不要在界面上做按钮，开发者无法主动退款，只能给文案引导用户去 App Store 申请，不承诺到账时间。

**支付闭环**：`requestVirtualPayment` 成功只代表收银台完成了付款，不代表已发货。服务端接收 `xpay_goods_deliver_notify` 并 ACK，推送丢失时用 `query_order` 查单兜底。`createOrder` 落 `status: 'pending'`，页面拿到 `paid` 才提示「购买成功」，否则提示「支付已提交，正在确认」。发货状态由服务端更新，客户端不写 `paid`。

**价格契约**：`priceCents` 单位是分，与微信后台该 `productId` 的登记价必须完全一致，不一致报 `-15013`。价格与 `productId` 都取自 `goods` 当前在售版本，代码里不写常量。已发布过体验版或正式版的小程序不要原地改微信侧登记价——旧页面仍按旧价下单，改完所有用户都付不了款；换价要新建道具（新 `productId`）、排好生效区间再切换，旧道具不停用。未发布过任何版本的小程序没有线上流量引用旧价，可以对同一 `productId` 重新发布后直接改库。

**生效区间**：`goods` 的行用 `effective_from` / `effective_until` 表达这一版什么时候可售，左闭右开，`effective_until` 为空表示长期有效。换价时把旧版本的 `effective_until` 收在新版本 `effective_from` 那一瞬：10 分钟内线上仍卖旧道具旧价，到点自动切到新版本，不需要改状态、不需要定时任务。`-15014` 表示微信侧还没生效（官方说明约 10 分钟），按「刚上架，稍后再试」提示，不引导用户反复重试。

按需求替换：表名与字段（默认 `goods` 需含 `sku` / `price_cents` / `product_id` / `status` / `effective_from` / `effective_until`；`goods_orders` 需含 `out_trade_no` / `status`）、页面文案、是否保留 `badge`。

## 接入步骤

1. 确认工程源码根目录，已有页面不覆盖。
2. 读取骨架资产原文，把 `pages/<page>/` 复制到工程同名位置，`utils/` 文件复制到工程 `utils/`。
3. 把新页面路径加入 `app.json` 的 `pages`，调整首页入口，保留已有配置（含 `lazyCodeLoading`）。
4. 按上面"按需求替换"修改。
5. 保存后修复已报告的原生校验问题。

## 边界

- 骨架页面不含登录、云请求、手写网络请求；需要时按 `cloud-service`。
- 只保留用户需要的字段和页面。
