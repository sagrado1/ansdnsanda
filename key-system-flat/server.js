require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require("path");
const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { Pool } = require("pg");

// ------------------------------------------------------------------
// CONFIG / ENV CHECK
// ------------------------------------------------------------------
const REQUIRED_ENVS = ["DATABASE_URL", "ADMIN_PASSWORD", "JWT_SECRET"];
for (const name of REQUIRED_ENVS) {
  if (!process.env[name]) {
    console.error(`ERRO: variavel de ambiente ${name} nao definida.`);
    process.exit(1);
  }
}

const KEY_PREFIX = process.env.KEY_PREFIX || "Smooth";

// ------------------------------------------------------------------
// BANCO DE DADOS
// ------------------------------------------------------------------
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL.includes("localhost")
    ? false
    : { rejectUnauthorized: false }
});

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS licenses (
      id            SERIAL PRIMARY KEY,
      license_key   TEXT UNIQUE NOT NULL,
      hwid          TEXT,
      status        TEXT NOT NULL DEFAULT 'active', -- active | banned
      note          TEXT,
      max_resets    INTEGER NOT NULL DEFAULT 3,
      resets_used   INTEGER NOT NULL DEFAULT 0,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      expires_at    TIMESTAMPTZ,
      last_seen_at  TIMESTAMPTZ,
      last_ip       TEXT
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS activity_log (
      id            SERIAL PRIMARY KEY,
      license_key   TEXT,
      event         TEXT NOT NULL,
      detail        TEXT,
      ip            TEXT,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function logEvent(license_key, event, detail, ip) {
  try {
    await pool.query(
      `INSERT INTO activity_log (license_key, event, detail, ip) VALUES ($1,$2,$3,$4)`,
      [license_key, event, detail || null, ip || null]
    );
  } catch (e) {
    console.error("Falha ao gravar log:", e.message);
  }
}

// ------------------------------------------------------------------
// GERADOR DE KEYS (Smooth-ABCDEFGH123456)
// ------------------------------------------------------------------
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sem 0/O e 1/I

function randomSegment(length) {
  let out = "";
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}

function generateKey(prefix = KEY_PREFIX) {
  return `${prefix}-${randomSegment(14)}`;
}

// ------------------------------------------------------------------
// AUTENTICACAO DO PAINEL (JWT)
// ------------------------------------------------------------------
function timingSafeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function requireAdmin(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: "Token ausente" });

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    if (payload.role !== "admin") throw new Error("role invalida");
    req.admin = true;
    next();
  } catch (e) {
    return res.status(401).json({ error: "Token invalido ou expirado" });
  }
}

// ------------------------------------------------------------------
// APP
// ------------------------------------------------------------------
const app = express();
app.use(cors());
app.use(express.json());

function getIp(req) {
  return (
    req.headers["x-forwarded-for"]?.split(",")[0].trim() ||
    req.socket.remoteAddress ||
    ""
  );
}

// ---------- PAINEL WEB (arquivos servidos direto da raiz do projeto) ----------
// Servimos so os 3 arquivos do painel explicitamente, sem expor o resto
// do codigo-fonte (server.js, package.json, etc).
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});
app.get("/app.js", (req, res) => {
  res.type("application/javascript");
  res.sendFile(path.join(__dirname, "app.js"));
});
app.get("/style.css", (req, res) => {
  res.type("text/css");
  res.sendFile(path.join(__dirname, "style.css"));
});

// ---------- LOGIN DO PAINEL ----------
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false
});

app.post("/api/auth/login", loginLimiter, (req, res) => {
  const { password } = req.body || {};
  if (!password || !timingSafeEqual(password, process.env.ADMIN_PASSWORD)) {
    return res.status(401).json({ error: "Senha incorreta" });
  }
  const token = jwt.sign({ role: "admin" }, process.env.JWT_SECRET, {
    expiresIn: "12h"
  });
  res.json({ token });
});

// ---------- VERIFICACAO PUBLICA (usada pelo SEU sistema) ----------
const verifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false
});

app.post("/api/verify", verifyLimiter, async (req, res) => {
  const { key, hwid } = req.body || {};
  const ip = getIp(req);

  if (!key || !hwid) {
    return res.status(400).json({ valid: false, reason: "missing_fields" });
  }

  try {
    const { rows } = await pool.query(
      "SELECT * FROM licenses WHERE license_key = $1",
      [key]
    );
    const license = rows[0];

    if (!license) {
      await logEvent(key, "verify_fail", "key_not_found", ip);
      return res.status(404).json({ valid: false, reason: "key_not_found" });
    }

    if (license.status === "banned") {
      await logEvent(key, "verify_fail", "banned", ip);
      return res.status(403).json({ valid: false, reason: "banned" });
    }

    if (license.expires_at && new Date(license.expires_at) < new Date()) {
      await logEvent(key, "verify_fail", "expired", ip);
      return res.status(403).json({ valid: false, reason: "expired" });
    }

    if (!license.hwid) {
      await pool.query(
        "UPDATE licenses SET hwid = $1, last_seen_at = NOW(), last_ip = $2 WHERE license_key = $3",
        [hwid, ip, key]
      );
      await logEvent(key, "hwid_bound", hwid, ip);
      return res.json({ valid: true, first_activation: true });
    }

    if (license.hwid !== hwid) {
      await logEvent(key, "verify_fail", "hwid_mismatch", ip);
      return res.status(403).json({ valid: false, reason: "hwid_mismatch" });
    }

    await pool.query(
      "UPDATE licenses SET last_seen_at = NOW(), last_ip = $1 WHERE license_key = $2",
      [ip, key]
    );

    return res.json({ valid: true, first_activation: false });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ valid: false, reason: "server_error" });
  }
});

// ---------- ROTAS ADMIN (protegidas) ----------
app.get("/api/keys", requireAdmin, async (req, res) => {
  const q = (req.query.q || "").trim();
  try {
    const { rows } = q
      ? await pool.query(
          `SELECT * FROM licenses WHERE license_key ILIKE $1 OR note ILIKE $1
           ORDER BY created_at DESC LIMIT 200`,
          [`%${q}%`]
        )
      : await pool.query(
          `SELECT * FROM licenses ORDER BY created_at DESC LIMIT 200`
        );
    res.json({ licenses: rows });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

app.post("/api/keys", requireAdmin, async (req, res) => {
  const { note, expires_in_days, max_resets } = req.body || {};
  const key = generateKey(KEY_PREFIX);
  const expiresAt = expires_in_days
    ? new Date(Date.now() + Number(expires_in_days) * 86400000)
    : null;

  try {
    const { rows } = await pool.query(
      `INSERT INTO licenses (license_key, note, expires_at, max_resets)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [key, note || null, expiresAt, max_resets ?? 3]
    );
    await logEvent(key, "created", note, getIp(req));
    res.json({ license: rows[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

app.post("/api/keys/:key/reset-hwid", requireAdmin, async (req, res) => {
  const { key } = req.params;
  try {
    const { rows } = await pool.query(
      `UPDATE licenses
       SET hwid = NULL, resets_used = resets_used + 1
       WHERE license_key = $1 RETURNING *`,
      [key]
    );
    if (!rows[0]) return res.status(404).json({ error: "key_not_found" });
    await logEvent(key, "hwid_reset", null, getIp(req));
    res.json({ license: rows[0] });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: "server_error" });
  }
});

app.post("/api/keys/:key/ban", requireAdmin, async (req, res) => {
  const { key } = req.params;
  try {
    const { rows } = await pool.query(
      `UPDATE licenses SET status = 'banned' WHERE license_key = $1 RETURNING *`,
      [key]
    );
    if (!rows[0]) return res.status(404).json({ error: "key_not_found" });
    await logEvent(key, "banned", null, getIp(req));
    res.json({ license: rows[0] });
  } catch (e) {
    res.status(500).json({ error: "server_error" });
  }
});

app.post("/api/keys/:key/unban", requireAdmin, async (req, res) => {
  const { key } = req.params;
  try {
    const { rows } = await pool.query(
      `UPDATE licenses SET status = 'active' WHERE license_key = $1 RETURNING *`,
      [key]
    );
    if (!rows[0]) return res.status(404).json({ error: "key_not_found" });
    await logEvent(key, "unbanned", null, getIp(req));
    res.json({ license: rows[0] });
  } catch (e) {
    res.status(500).json({ error: "server_error" });
  }
});

app.delete("/api/keys/:key", requireAdmin, async (req, res) => {
  const { key } = req.params;
  try {
    const { rowCount } = await pool.query(
      "DELETE FROM licenses WHERE license_key = $1",
      [key]
    );
    if (!rowCount) return res.status(404).json({ error: "key_not_found" });
    await logEvent(key, "deleted", null, getIp(req));
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: "server_error" });
  }
});

app.get("/api/keys/:key/log", requireAdmin, async (req, res) => {
  const { key } = req.params;
  try {
    const { rows } = await pool.query(
      `SELECT * FROM activity_log WHERE license_key = $1 ORDER BY created_at DESC LIMIT 100`,
      [key]
    );
    res.json({ log: rows });
  } catch (e) {
    res.status(500).json({ error: "server_error" });
  }
});

app.get("/api/health", (req, res) => res.json({ ok: true }));

// ------------------------------------------------------------------
// START
// ------------------------------------------------------------------
const PORT = process.env.PORT || 3000;

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Servidor rodando na porta ${PORT}`);
    });
  })
  .catch((e) => {
    console.error("Falha ao iniciar banco de dados:", e);
    process.exit(1);
  });
