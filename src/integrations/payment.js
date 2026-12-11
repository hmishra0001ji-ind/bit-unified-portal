class MockPaymentProvider {
  async createOrder({amount, currency='INR', reference}) { return { ok:true, provider:'mock', orderId:`ord_${reference}`, amount, currency }; }
  async verifyWebhook(){ return { ok:true, verified:true }; }
}
class RazorpayLikeProvider {
  constructor(cfg){ this.cfg=cfg; }
  async createOrder({amount,currency='INR',reference}) { if(!this.cfg.key) throw new Error('PAYMENT_KEY missing'); return { ok:true, provider:'razorpay-like', orderId:`ord_${reference}`, amount, currency }; }
  async verifyWebhook(){ return { ok:false, verified:false, reason:'implement signature verify' }; }
}
function makePaymentProvider(env=process.env){
  return (env.PAYMENT_PROVIDER==='razorpay' && env.PAYMENT_KEY) ? new RazorpayLikeProvider({key:env.PAYMENT_KEY,secret:env.PAYMENT_SECRET}) : new MockPaymentProvider();
}
module.exports = { makePaymentProvider, MockPaymentProvider, RazorpayLikeProvider };
