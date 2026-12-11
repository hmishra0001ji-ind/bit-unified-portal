module.exports = {
  apps: [{
    name: "bit-portal",
    script: "src/server.js",
    instances: 1,
    exec_mode: "fork",
    env: { NODE_ENV: "development", PORT: 3000, SEED_DEMO: "true" },
    env_production: { NODE_ENV: "production", PORT: 3000, SEED_DEMO: "false" }
  }]
}
