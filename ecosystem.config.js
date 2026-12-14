// pm2 start ecosystem.config.js && pm2 save && pm2 startup   (auto-start on boot)
module.exports = {
  apps: [
    { name: "smmc-app", script: "src/server.js", env: { NODE_ENV: "production" } },
    { name: "litestream", script: "litestream", args: "replicate -config litestream.yml", interpreter: "none" },
  ],
};
