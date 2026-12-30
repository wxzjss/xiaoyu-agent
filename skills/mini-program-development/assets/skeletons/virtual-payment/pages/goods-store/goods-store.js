const { fetchProps, createOrder, fetchOrderStatus } = require('../../utils/goods');
const { requestVirtualPayment } = require('../../utils/payment');

Page({
    data: {
        viewState: 'loading',
        errorMessage: '',
        goods: [],
        buyingId: 0,
    },

    onShow() {
        this.refresh();
    },

    async refresh() {
        const result = await fetchProps();
        if (result.error || !result.data) {
            this.setData({
                viewState: 'error',
                errorMessage: result.error ? result.error.message : '读取道具失败',
            });
            return;
        }
        this.setData({ viewState: result.data.length ? 'ready' : 'empty', goods: result.data });
    },

    async onBuy(event) {
        const id = event.currentTarget.dataset.id;
        const goods = this.data.goods.filter(function (item) { return item.id === id; })[0];
        if (!goods) {
            return;
        }
        // 未拿到 productId 的道具不可能在微信侧买到，先挡住，不要让用户去撞端上错误。
        if (!goods.published) {
            this.showMessage('这个道具还没在微信侧发布，暂时不能购买');
            return;
        }
        if (this.data.buyingId) {
            return;
        }

        this.setData({ buyingId: id });
        try {
            const payment = await requestVirtualPayment({
                productId: goods.productId,
                priceCents: goods.priceCents,
            });
            const saved = await createOrder({
                goods: goods,
                outTradeNo: payment.outTradeNo,
            });
            if (saved.error) {
                this.setData({ buyingId: 0 });
                this.showMessage('支付已完成，但订单没记上，请联系客服并提供单号 ' + payment.outTradeNo);
                await this.refresh();
                return;
            }
            // 前端回调只代表收银台完成了付款，发货以服务端收到微信推送为准。
            // 所以这里只查一次订单状态：已发货才算购买成功，否则按「等待确认」提示。
            const confirmed = await fetchOrderStatus(payment.outTradeNo);
            this.setData({ buyingId: 0 });
            if (confirmed.status === 'paid') {
                wx.showToast({ title: '购买成功', icon: 'success', duration: 1600 });
            } else {
                this.showMessage('支付已提交，正在确认，稍后可在订单里查看');
            }
            await this.refresh();
        } catch (error) {
            this.setData({ buyingId: 0 });
            this.handlePaymentError(error);
        }
    },

    /**
     * 支付失败只做两件事：把可读原因告诉用户，并说明下一步。
     *
     * retryable 为 true 表示等一会再点可能成功，标题给「请稍后再试」；
     * 为 false 表示价格不符、未发布、资质受限这类要改配置的问题，重试一定还是失败，
     * 标题给「暂时无法购买」，原因交给开发者从日志里查。
     *
     * 不提供「再试一次」按钮自动重放支付：重放会换新单号并再次拉起收银台，
     * 而用户可能已经付过款。按钮统一是「知道了」，用户关掉后自己再点购买即可。
     */
    handlePaymentError(error) {
        const retryable = Boolean(error && error.retryable);
        const message = (error && error.message) || '支付没有完成，请稍后重试';
        wx.showModal({
            title: retryable ? '请稍后再试' : '暂时无法购买',
            content: message,
            showCancel: false,
            confirmText: '知道了',
            success: () => {
                this.refresh();
            },
        });
    },

    showMessage(message) {
        wx.showToast({ title: message, icon: 'none', duration: 2000 });
    },

    onRetry() {
        this.setData({ viewState: 'loading', errorMessage: '' });
        this.refresh();
    },
});
