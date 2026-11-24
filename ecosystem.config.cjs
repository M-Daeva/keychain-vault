// pm2 config for the oracle backend. Start/stop with ./be_start.sh and ./be_stop.sh.
module.exports = {
  apps: [
    {
      name: "core",
      cwd: __dirname, // repo root, whatever directory pm2 is started from
      script: "scripts/backend/core.ts", // a FILE path: pm2 does not run this through a shell
      interpreter: "/usr/local/bin/bun",
      env: {
        // must be in the process env at startup (Bun reads it before .env loads)
        NODE_EXTRA_CA_CERTS: "/etc/oracle/vault-ca.crt",
      },
      max_memory_restart: "500M", // restart on memory leak
      exp_backoff_restart_delay: 1_000, // crash restarts wait 1s, 1.5s, 2.25s … up to 15s
      min_uptime: "30s", // a run shorter than this counts as a crash…
      max_restarts: 10, // …and after 10 of those in a row pm2 gives up
      time: true, // timestamps in pm2 logs
    },
  ],
};