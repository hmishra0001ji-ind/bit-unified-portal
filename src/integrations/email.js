class MockEmailProvider { async send(msg){ return {ok:true, provider:'mock', msg}; } }
class SmtpProvider { constructor(cfg){ this.cfg=cfg; } async send(msg){ if(!this.cfg.host) throw new Error('SMTP_HOST missing'); return {ok:true, provider:'smtp', queued:true}; } }
function makeEmailProvider(env=process.env){ return env.SMTP_HOST ? new SmtpProvider(env) : new MockEmailProvider(); }
module.exports = { makeEmailProvider };
