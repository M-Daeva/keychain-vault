// signing-guard: a Vault-compatible allowlist proxy in front of Vault transit.
//
// The backend points solana-keychain's vault backend at this service instead
// of at Vault. It exposes ONLY:
//
//   POST /v1/auth/approle/login          → forwarded (per-IP throttled)
//   GET  /v1/transit/keys/<KEY>          → forwarded (keychain isAvailable)
//   POST /v1/transit/sign/<KEY>          → decoded + policy-checked, then forwarded
//   GET  /v1/sys/health                  → forwarded (monitoring)
//
// Everything else is 404. Vault still authenticates the token, applies its own
// ACL policy and CIDR binding, and writes the audit log — the guard adds a
// second, independent "is this transaction something we'd ever want?" check.
import { readFileSync } from "node:fs";
import https from "node:https";
import type { IncomingMessage, ServerResponse } from "node:http";
import { compilePolicy, evaluate, PolicyViolation, type Policy } from "./policy.ts";

const env = (k: string, d?: string): string => {
  const v = process.env[k] ?? d;
  if (v === undefined) throw new Error(`missing env ${k}`);
  return v;
};

const PORT = Number(env("GUARD_LISTEN_PORT", "8443"));
const UPSTREAM = new URL(env("VAULT_UPSTREAM", "https://vault:8200"));
const UPSTREAM_CA = readFileSync(env("GUARD_TLS_CA"));
const ALLOWED = env("GUARD_ALLOWED_CIDRS").split(",").map((s) => s.trim()).filter(Boolean);
const ALERT_WEBHOOK = process.env.GUARD_ALERT_WEBHOOK; // optional: Slack-compatible {text}
const MAX_BODY = 64 * 1024;

const policy = compilePolicy(JSON.parse(readFileSync(env("GUARD_POLICY_FILE"), "utf8")) as Policy);
const KEY = policy.raw.keyName;
const SIGN_PATH = `/v1/transit/sign/${KEY}`;
const KEY_PATH = `/v1/transit/keys/${KEY}`;

// ---------------------------------------------------------------------------
// logging / alerting
// ---------------------------------------------------------------------------

function log(level: "info" | "warn" | "crit", event: string, fields: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields }));
}

function alert(text: string) {
  if (!ALERT_WEBHOOK) return;
  fetch(ALERT_WEBHOOK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: `[signing-guard] ${text}` }),
  }).catch((e) => log("warn", "alert_failed", { error: String(e) }));
}

// ---------------------------------------------------------------------------
// IP allowlist (IPv4 CIDR)
// ---------------------------------------------------------------------------

function ipv4ToInt(ip: string): number | null {
  const m = ip.replace(/^::ffff:/, "").match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

function ipAllowed(ip: string): boolean {
  const addr = ipv4ToInt(ip);
  if (addr === null) return false;
  return ALLOWED.some((cidr) => {
    const [base, bitsStr = "32"] = cidr.split("/");
    const baseInt = ipv4ToInt(base);
    const bits = Number(bitsStr);
    if (baseInt === null || bits < 0 || bits > 32) return false;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (addr & mask) === (baseInt & mask);
  });
}

// ---------------------------------------------------------------------------
// Rate limits + lockdown (circuit breaker)
// ---------------------------------------------------------------------------

class Window {
  private hits: number[] = [];
  private readonly ms: number;
  private readonly max: number;
  constructor(ms: number, max: number) {
    this.ms = ms;
    this.max = max;
  }
  /** true if one more event fits; records it */
  take(now = Date.now()): boolean {
    this.hits = this.hits.filter((t) => now - t < this.ms);
    if (this.hits.length >= this.max) return false;
    this.hits.push(now);
    return true;
  }
}

const signPerMinute = new Window(60_000, policy.raw.rateLimit.perMinute);
const signPerHour = new Window(3_600_000, policy.raw.rateLimit.perHour);
const rejections = new Window(3_600_000, policy.raw.lockdown.maxRejectionsPerHour);
const loginWindows = new Map<string, Window>();

/**
 * Once tripped, ALL signing stops until a human restarts the container
 * (`docker compose restart signing-guard`). A compromised backend that starts
 * probing the policy burns through the rejection budget quickly.
 */
let lockedDown = false;

function recordRejection(ip: string, reason: string) {
  if (!rejections.take()) {
    if (!lockedDown) {
      lockedDown = true;
      log("crit", "lockdown", { ip, reason });
      alert(`LOCKDOWN: too many rejected signing requests. Last: ${reason}. Restart the guard after investigating.`);
    }
  } else {
    alert(`rejected signing request from ${ip}: ${reason}`);
  }
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

function reply(res: ServerResponse, status: number, errors: string[]) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ errors }));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Forward to Vault with a minimal, rebuilt header set. */
function forward(
  req: IncomingMessage,
  res: ServerResponse,
  clientIp: string,
  path: string,
  body?: Buffer
): Promise<number> {
  return new Promise((resolve) => {
    const headers: Record<string, string> = { "X-Forwarded-For": clientIp };
    const token = req.headers["x-vault-token"];
    if (typeof token === "string") headers["X-Vault-Token"] = token;
    if (body) {
      headers["Content-Type"] = "application/json";
      headers["Content-Length"] = String(body.length);
    }

    const up = https.request(
      {
        host: UPSTREAM.hostname,
        port: UPSTREAM.port || 443,
        path,
        method: req.method,
        headers,
        ca: UPSTREAM_CA,
        minVersion: "TLSv1.3",
        timeout: 10_000,
      },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, { "Content-Type": "application/json" });
        upRes.pipe(res);
        upRes.on("end", () => resolve(upRes.statusCode ?? 502));
      }
    );
    up.on("timeout", () => up.destroy(new Error("upstream timeout")));
    up.on("error", (e) => {
      log("warn", "upstream_error", { error: e.message });
      if (!res.headersSent) reply(res, 502, ["vault unreachable"]);
      resolve(502);
    });
    up.end(body);
  });
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async function handleSign(req: IncomingMessage, res: ServerResponse, ip: string) {
  if (lockedDown) {
    log("warn", "sign_refused_lockdown", { ip });
    return reply(res, 503, ["signing-guard is in lockdown; operator action required"]);
  }

  let input: string;
  try {
    const parsed = JSON.parse((await readBody(req)).toString("utf8"));
    // Only {"input": "<base64>"} — no batch_input, key_version, prehashed, context, …
    const keys = Object.keys(parsed ?? {});
    if (keys.length !== 1 || keys[0] !== "input" || typeof parsed.input !== "string") {
      throw new PolicyViolation(`unsupported sign request fields: ${keys.join(",")}`);
    }
    input = parsed.input;
  } catch (e) {
    const reason = e instanceof PolicyViolation ? e.message : "malformed request body";
    log("warn", "sign_rejected", { ip, reason });
    recordRejection(ip, reason);
    return reply(res, 400, [reason]);
  }

  const bytes = Buffer.from(input, "base64");
  if (bytes.toString("base64") !== input) {
    recordRejection(ip, "non-canonical base64");
    return reply(res, 400, ["non-canonical base64 input"]);
  }

  let decision: ReturnType<typeof evaluate>;
  try {
    decision = evaluate(policy, bytes);
  } catch (e) {
    const reason = e instanceof PolicyViolation ? e.message : `policy error: ${String(e)}`;
    log("warn", "sign_rejected", { ip, reason });
    recordRejection(ip, reason);
    return reply(res, 403, [`signing-guard: ${reason}`]);
  }

  if (!signPerMinute.take() || !signPerHour.take()) {
    log("warn", "sign_rate_limited", { ip, tx: decision.summary });
    alert(`rate limit hit by ${ip}`);
    return reply(res, 429, ["signing-guard: rate limit exceeded"]);
  }

  const status = await forward(req, res, ip, SIGN_PATH, Buffer.from(JSON.stringify({ input })));
  if (status === 200) decision.commit();
  log("info", "sign", { ip, status, tx: decision.summary });
}

async function handleLogin(req: IncomingMessage, res: ServerResponse, ip: string) {
  let w = loginWindows.get(ip);
  if (!w) loginWindows.set(ip, (w = new Window(60_000, 10)));
  if (!w.take()) return reply(res, 429, ["too many login attempts"]);

  let body: Buffer;
  try {
    const parsed = JSON.parse((await readBody(req)).toString("utf8"));
    if (typeof parsed.role_id !== "string" || typeof parsed.secret_id !== "string") throw new Error();
    body = Buffer.from(JSON.stringify({ role_id: parsed.role_id, secret_id: parsed.secret_id }));
  } catch {
    return reply(res, 400, ["expected {role_id, secret_id}"]);
  }
  const status = await forward(req, res, ip, "/v1/auth/approle/login", body);
  log(status === 200 ? "info" : "warn", "login", { ip, status });
}

const server = https.createServer(
  {
    cert: readFileSync(env("GUARD_TLS_CERT")),
    key: readFileSync(env("GUARD_TLS_KEY")),
    minVersion: "TLSv1.2",
  },
  async (req, res) => {
    const ip = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    try {
      if (!ipAllowed(ip)) {
        log("warn", "ip_blocked", { ip, url: req.url });
        req.socket.destroy();
        return;
      }

      // Exact path match, no query strings, no encoded tricks
      const url = req.url ?? "";
      const route = `${req.method} ${url}`;

      if (route === `POST ${SIGN_PATH}`) return await handleSign(req, res, ip);
      if (route === "POST /v1/auth/approle/login") return await handleLogin(req, res, ip);
      if (route === `GET ${KEY_PATH}`) {
        await forward(req, res, ip, KEY_PATH);
        return;
      }
      if (route === "GET /v1/sys/health") {
        await forward(req, res, ip, "/v1/sys/health");
        return;
      }

      log("warn", "route_blocked", { ip, route });
      reply(res, 404, ["blocked by signing-guard"]);
    } catch (e) {
      log("warn", "handler_error", { ip, error: String(e) });
      if (!res.headersSent) reply(res, 500, ["internal error"]);
    }
  }
);

server.headersTimeout = 10_000;
server.requestTimeout = 15_000;

server.listen(PORT, () => {
  log("info", "started", {
    port: PORT,
    key: KEY,
    signer: policy.signer.toBase58(),
    allowed: ALLOWED,
    rules: policy.rules.map((r) => `${r.name} @ ${r.program.toBase58()}`),
  });
});
