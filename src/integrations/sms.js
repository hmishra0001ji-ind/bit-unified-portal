class MockSmsProvider { async send(msg){ return {ok:true, provider:'mock', msg}; } }
class HttpSmsProvider { constructor(cfg){ this.cfg=cfg; } async send(msg){ if(!this.cfg.url) throw new Error('SMS_URL missing'); return {ok:true, provider:'http-sms'}; } }
function makeSmsProvider(env=process.env){ return env.SMS_URL ? new HttpSmsProvider({url:env.SMS_URL,key:env.SMS_KEY}) : new MockSmsProvider(); }
module.exports = { makeSmsProvider };
