// Minimal Vault transit + AppRole mock for integration testing.
import https from "node:https";
import crypto from "node:crypto";
import fs from "node:fs";

const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
const rawPub = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
fs.writeFileSync("mock-pub.b64", rawPub.toString("base64"));
const ROLE = "role-1", SECRET = "secret-1", KEY = "oracle-worker";
const tokens = new Map(); // token -> expiry
let signCount = 0;

https.createServer({ cert: fs.readFileSync("tls/vault/server.crt"), key: fs.readFileSync("tls/vault/server.key") }, (req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const send = (s, o) => { res.writeHead(s, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
    const xff = req.headers["x-forwarded-for"];
    console.error(`[vault] ${req.method} ${req.url} xff=${xff} token=${req.headers["x-vault-token"] ? "yes" : "no"} headers=${Object.keys(req.headers).join(",")}`);
    // emulate secret_id_bound_cidrs / token_bound_cidrs = 127.0.0.1/32
    if (xff !== "127.0.0.1") return send(403, { errors: ["permission denied"] });
    if (req.url === "/v1/auth/approle/login" && req.method === "POST") {
      const b = JSON.parse(body);
      if (b.role_id !== ROLE || b.secret_id !== SECRET) return send(400, { errors: ["invalid role or secret ID"] });
      const t = "hvs." + crypto.randomBytes(8).toString("hex");
      tokens.set(t, Date.now() + 3600e3);
      return send(200, { auth: { client_token: t, lease_duration: 3600 } });
    }
    const t = req.headers["x-vault-token"];
    if (!tokens.has(t)) return send(403, { errors: ["permission denied"] });
    if (req.url === `/v1/transit/keys/${KEY}` && req.method === "GET") {
      return send(200, { data: { type: "ed25519", supports_signing: true, latest_version: 1, keys: { 1: { public_key: rawPub.toString("base64") } } } });
    }
    if (req.url === `/v1/transit/sign/${KEY}` && req.method === "POST") {
      const sig = crypto.sign(null, Buffer.from(JSON.parse(body).input, "base64"), privateKey);
      signCount++;
      return send(200, { data: { signature: "vault:v1:" + sig.toString("base64"), key_version: 1 } });
    }
    send(404, { errors: [] });
  });
}).listen(Number(process.env.MOCK_VAULT_PORT ?? 18200), function () {
  console.error(`[vault] mock listening ${this.address().port}`);
});
