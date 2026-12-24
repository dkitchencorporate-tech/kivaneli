const crypto = require('crypto');
const { sql } = require('./_db');

let schemaPromise = null;

function ensureSecuritySchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await sql`
        CREATE TABLE IF NOT EXISTS admin_auth_state (
          email         TEXT PRIMARY KEY,
          token_version INTEGER NOT NULL DEFAULT 1,
          updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS admin_otp_codes (
          challenge_id TEXT PRIMARY KEY,
          email        TEXT NOT NULL,
          code_hash    TEXT NOT NULL,
          attempts     INTEGER NOT NULL DEFAULT 0,
          expires_at   TIMESTAMPTZ NOT NULL,
          used_at      TIMESTAMPTZ,
          created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS rate_limits (
          key      TEXT PRIMARY KEY,
          count    INTEGER NOT NULL DEFAULT 1,
          reset_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS admin_audit_log (
          id          SERIAL PRIMARY KEY,
          actor_email TEXT NOT NULL,
          action      TEXT NOT NULL,
          target      TEXT,
          ip          TEXT,
          metadata    JSONB,
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS webhook_events (
          source       TEXT NOT NULL,
          event_id     TEXT NOT NULL,
          topic        TEXT,
          processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (source, event_id)
        )
      `;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS utm JSONB`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS tracking_url TEXT`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS dropea_reliability JSONB`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS estimated_profit NUMERIC(10,2)`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS stale_alert_sent_at TIMESTAMPTZ`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS customer_province TEXT`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS dropea_cost_required NUMERIC(10,2)`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS cross_sell_data JSONB`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS followup_24h_sent_at TIMESTAMPTZ`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS followup_72h_sent_at TIMESTAMPTZ`;
      await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS dropea_expenses JSONB`;
      await sql`
        CREATE TABLE IF NOT EXISTS support_inquiries (
          id             SERIAL PRIMARY KEY,
          product_slug   TEXT,
          page_path      TEXT,
          customer_name  TEXT NOT NULL,
          customer_email TEXT NOT NULL,
          message        TEXT NOT NULL,
          status         TEXT NOT NULL DEFAULT 'OPEN',
          created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
          resolved_at    TIMESTAMPTZ
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS raffle_entries (
          id          SERIAL PRIMARY KEY,
          category    TEXT NOT NULL DEFAULT 'belleza',
          name        TEXT NOT NULL,
          email       TEXT NOT NULL,
          phone       TEXT,
          source_path TEXT,
          created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
          UNIQUE(category, email)
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS checkout_attempts (
          id             SERIAL PRIMARY KEY,
          landing_path   TEXT NOT NULL,
          origin_source  TEXT NOT NULL DEFAULT 'directo',
          event_type     TEXT NOT NULL,
          payment_method TEXT,
          error_code     TEXT,
          error_message  TEXT,
          order_number   TEXT,
          utm            JSONB,
          created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS landing_funnel_daily (
          day             DATE NOT NULL,
          landing_path    TEXT NOT NULL,
          origin_source   TEXT NOT NULL DEFAULT 'directo',
          visits          INTEGER NOT NULL DEFAULT 0,
          view_content    INTEGER NOT NULL DEFAULT 0,
          form_starts     INTEGER NOT NULL DEFAULT 0,
          leads_cod       INTEGER NOT NULL DEFAULT 0,
          purchases_card  INTEGER NOT NULL DEFAULT 0,
          checkout_errors INTEGER NOT NULL DEFAULT 0,
          updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (day, landing_path, origin_source)
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS idx_checkout_attempts_created ON checkout_attempts(created_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_landing_funnel_day ON landing_funnel_daily(day DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_raffle_category_created ON raffle_entries(category, created_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_support_inquiries_status ON support_inquiries(status, created_at DESC)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_admin_otp_expires ON admin_otp_codes(expires_at)`;
      await sql`CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at)`;
    })().catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

function getClientIp(req) {
  const realIp = req && req.headers ? req.headers['x-real-ip'] : null;
  if (realIp) return String(Array.isArray(realIp) ? realIp[0] : realIp).trim();

  const forwarded = req && req.headers ? req.headers['x-forwarded-for'] : null;
  if (forwarded) {
    const first = String(Array.isArray(forwarded) ? forwarded[0] : forwarded).split(',')[0].trim();
    if (first) return first;
  }

  return (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

const PREVIEW_ORIGIN_RE = /^https:\/\/kivaneli(?:-[a-z0-9-]+)?-architect-project\.vercel\.app$/i;

function isAllowedOrigin(origin) {
  if (!origin) return false;
  const normalized = String(origin).trim().replace(/\/+$/, '');
  const siteUrl = process.env.SITE_URL ? String(process.env.SITE_URL).trim().replace(/\/+$/, '') : null;
  const vercelUrl = process.env.VERCEL_URL
    ? `https://${String(process.env.VERCEL_URL).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')}`
    : null;

  if (
    normalized === 'https://kivaneli.es' ||
    normalized === 'https://www.kivaneli.es' ||
    (siteUrl && normalized === siteUrl) ||
    (vercelUrl && normalized === vercelUrl) ||
    PREVIEW_ORIGIN_RE.test(normalized)
  ) {
    return true;
  }
  return false;
}

function applyCors(req, res, { methods = 'GET, POST, OPTIONS', allowCredentials = false, noStore = false, allowPublicOrigins = false } = {}) {
  const rawOrigin = req && req.headers ? req.headers.origin : null;
  const origin = Array.isArray(rawOrigin) ? rawOrigin[0] : rawOrigin;

  res.setHeader('Vary', 'Origin');
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    if (allowCredentials) {
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    }
  } else if (!origin && allowPublicOrigins) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }

  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (noStore) {
    res.setHeader('Cache-Control', 'no-store, private');
  }
}

async function enforceRateLimit(req, res, bucket, limit, windowSec, subject) {
  await ensureSecuritySchema();
  const id = subject != null ? String(subject).trim().toLowerCase() : getClientIp(req);
  const key = `${bucket}:${id}`.slice(0, 180);

  const [row] = await sql`
    INSERT INTO rate_limits (key, count, reset_at)
    VALUES (${key}, 1, now() + make_interval(secs => ${windowSec}))
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
      reset_at = CASE WHEN rate_limits.reset_at <= now() THEN now() + make_interval(secs => ${windowSec}) ELSE rate_limits.reset_at END
    RETURNING count, GREATEST(1, EXTRACT(EPOCH FROM (reset_at - now()))::INT) AS retry_after
  `;

  if (Math.random() < 0.02) {
    sql`DELETE FROM rate_limits WHERE reset_at < now() - interval '1 hour'`.catch(() => {});
  }

  if (row && Number(row.count) > limit) {
    if (res && typeof res.setHeader === 'function') {
      res.setHeader('Retry-After', String(row.retry_after || windowSec));
    }
    const err = new Error('Demasiadas solicitudes. Espera unos minutos e inténtalo de nuevo.');
    err.statusCode = 429;
    throw err;
  }
}

async function logAdminAction(req, actorEmail, action, target = null, metadata = null) {
  try {
    await ensureSecuritySchema();
    const ip = getClientIp(req);
    const metaJson = metadata ? JSON.stringify(metadata) : null;
    await sql`
      INSERT INTO admin_audit_log (actor_email, action, target, ip, metadata)
      VALUES (${String(actorEmail || 'unknown')}, ${String(action)}, ${target ? String(target) : null}, ${ip}, ${metaJson}::jsonb)
    `;
  } catch (err) {
    console.error('Audit log error (non-fatal):', err.message);
  }
}

function sendSafeError(res, err, context = 'api') {
  const status = err && Number(err.statusCode);
  if (status >= 400 && status < 500) {
    return res.status(status).json({
      success: false,
      error: err.message || 'Solicitud no válida'
    });
  }
  console.error(`[${context}] Internal Error:`, err);
  return res.status(500).json({
    success: false,
    error: 'Error interno del servidor. Inténtalo de nuevo en unos minutos.'
  });
}

function readRawBodyBuffer(req) {
  if (Buffer.isBuffer(req.body)) return Promise.resolve(req.body);
  if (typeof req.body === 'string') return Promise.resolve(Buffer.from(req.body, 'utf8'));

  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function getQueryParam(req, name) {
  if (req && req.query && req.query[name] != null) {
    const val = req.query[name];
    return Array.isArray(val) ? val[0] : String(val);
  }
  if (req && req.url) {
    try {
      const parsed = new URL(req.url, 'https://kivaneli.local');
      const val = parsed.searchParams.get(name);
      if (val != null) return val;
    } catch {}
  }
  return '';
}

function timingSafeTextEqual(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  ensureSecuritySchema,
  getClientIp,
  isAllowedOrigin,
  applyCors,
  enforceRateLimit,
  logAdminAction,
  sendSafeError,
  readRawBodyBuffer,
  getQueryParam,
  timingSafeTextEqual
};
