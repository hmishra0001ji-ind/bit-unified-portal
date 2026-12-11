class MockSsoProvider { async getLoginUrl(){ return '/portal'; } async verifyCallback(){ return {ok:false, reason:'not configured'}; } }
class OidcProvider { constructor(cfg){ this.cfg=cfg; } async getLoginUrl(){ if(!this.cfg.issuer) throw new Error('OIDC_ISSUER missing'); return `${this.cfg.issuer}/authorize`; } }
function makeSsoProvider(env=process.env){ return env.OIDC_ISSUER ? new OidcProvider({issuer:env.OIDC_ISSUER,clientId:env.OIDC_CLIENT_ID}) : new MockSsoProvider(); }
module.exports = { makeSsoProvider };
