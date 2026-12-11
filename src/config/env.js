const requiredInProd = ['SESSION_SECRET'];
function validateEnv(env=process.env){
  const isProd = env.NODE_ENV === 'production';
  const missing = requiredInProd.filter(k => !env[k] || (k==='SESSION_SECRET' && env[k]==='dev-secret-change-me'));
  if (isProd && missing.length) {
    throw new Error(`Missing required env: ${missing.join(', ')}`);
  }
  return {
    port: Number(env.PORT || 3000),
    nodeEnv: env.NODE_ENV || 'development',
    seedDemo: String(env.SEED_DEMO ?? (isProd ? 'false' : 'true')).toLowerCase() !== 'false',
    sessionSecret: env.SESSION_SECRET || 'dev-secret-change-me',
    isProd,
  };
}
module.exports = { validateEnv };
