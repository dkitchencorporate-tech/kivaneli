// Lightweight cookie-free funnel telemetry & non-PII checkout attempt logger.
// Never stores personal data (no name, email, phone, address, or IP) before order submission,
// and swallows all errors so checkout flows are never impacted.

const { sql } = require('./_db');
const { ensureSecuritySchema } = require('./_security');

const ALLOWED_LANDINGS = new Set([
  '/tienda',
  '/bolsas',
  '/cepillo',
  '/perchas',
  '/espejo',
  '/organizador',
  '/limpiador',
  '/belleza'
]);

const BOT_UA_RE = /bot|crawl|spider|slurp|facebookexternalhit|facebot|whatsapp|telegrambot|twitterbot|linkedinbot|headlesschrome|playwright|puppeteer|lighthouse|gtmetrix|pagespeed|pingdom|uptimerobot|preview|curl\/|wget\/|python-requests/i;

function isLikelyBotUserAgent(userAgent) {
  const ua = String(userAgent || '').trim();
  if (!ua) return false;
  return BOT_UA_RE.test(ua);
}

function normalizeLandingPath(rawPath) {
  let clean = String(rawPath || '').split('?')[0].split('#')[0].trim().toLowerCase();
  clean = clean.replace(/\.html$/i, '').replace(/\/+$/, '');
  if (!clean || clean === '/') return '/tienda';
  if (ALLOWED_LANDINGS.has(clean)) return clean;
  return null;
}

function normalizeOrigin(utm, referer) {
  const src = utm && typeof utm === 'object' ? String(utm.source || '').trim().toLowerCase() : '';
  if (src) {
    if (src === 'fb' || src === 'facebook' || src === 'meta') return 'facebook';
    if (src === 'ig' || src === 'instagram') return 'instagram';
    if (src.includes('cross_sell')) return 'cross_sell';
    const sanitized = src.replace(/[^a-z0-9_-]/g, '').slice(0, 32);
    if (sanitized) return sanitized;
  }
  const ref = String(referer || '').toLowerCase();
  if (ref.includes('facebook.com') || ref.includes('fb.com') || ref.includes('fb.me') || ref.includes('m.facebook.com') || ref.includes('l.facebook.com')) {
    return 'facebook';
  }
  if (ref.includes('instagram.com') || ref.includes('l.instagram.com')) return 'instagram';
  if (ref.includes('tiktok.com')) return 'tiktok';
  if (ref.includes('google.')) return 'google';
  if (ref && !ref.includes('kivaneli.es')) return 'otro';
  return 'directo';
}

function sanitizeUtmSafe(rawUtm) {
  if (!rawUtm || typeof rawUtm !== 'object') return null;
  const out = {};
  for (const k of ['source', 'medium', 'campaign', 'content', 'term']) {
    const v = rawUtm[k];
    if (typeof v === 'string' && v.trim()) {
      out[k] = v.trim().slice(0, 120);
    }
  }
  return Object.keys(out).length ? out : null;
}

async function recordFunnelStep({ landingPath, utm = null, referer = '', userAgent = '', step, skipBotCheck = false }) {
  try {
    if (!skipBotCheck && isLikelyBotUserAgent(userAgent)) return { skipped: 'BOT' };
    const landing = normalizeLandingPath(landingPath);
    if (!landing) return { skipped: 'INVALID_LANDING' };
    const origin = normalizeOrigin(utm, referer);

    const vInc = step === 'visit' ? 1 : 0;
    const vcInc = step === 'view_content' ? 1 : 0;
    const fsInc = step === 'form_start' ? 1 : 0;
    const lcInc = step === 'lead_cod' ? 1 : 0;
    const pcInc = step === 'purchase_card' ? 1 : 0;
    const errInc = step === 'checkout_err' ? 1 : 0;
    if (!(vInc || vcInc || fsInc || lcInc || pcInc || errInc)) return { skipped: 'INVALID_STEP' };

    await ensureSecuritySchema();
    await sql`
      INSERT INTO landing_funnel_daily (
        day, landing_path, origin_source,
        visits, view_content, form_starts, leads_cod, purchases_card, checkout_errors
      ) VALUES (
        (now() AT TIME ZONE 'Europe/Madrid')::date, ${landing}, ${origin},
        ${vInc}, ${vcInc}, ${fsInc}, ${lcInc}, ${pcInc}, ${errInc}
      )
      ON CONFLICT (day, landing_path, origin_source) DO UPDATE SET
        visits = landing_funnel_daily.visits + ${vInc},
        view_content = landing_funnel_daily.view_content + ${vcInc},
        form_starts = landing_funnel_daily.form_starts + ${fsInc},
        leads_cod = landing_funnel_daily.leads_cod + ${lcInc},
        purchases_card = landing_funnel_daily.purchases_card + ${pcInc},
        checkout_errors = landing_funnel_daily.checkout_errors + ${errInc},
        updated_at = now()
    `;
    return { ok: true, landing, origin, step };
  } catch (err) {
    console.warn('[telemetry:funnel] non-fatal:', err.message);
    return { skipped: 'ERROR' };
  }
}

async function recordCheckoutAttempt({
  landingPath = '',
  eventType = 'FORM_START',
  paymentMethod = null,
  errorCode = null,
  errorMessage = null,
  orderNumber = null,
  utm = null,
  referer = '',
  userAgent = '',
  skipBotCheck = false
}) {
  try {
    if (!skipBotCheck && isLikelyBotUserAgent(userAgent)) return { skipped: 'BOT' };
    const landing = normalizeLandingPath(landingPath) || '/tienda';
    const origin = normalizeOrigin(utm, referer);
    const cleanUtm = sanitizeUtmSafe(utm);
    const safeType = String(eventType || 'EVENT').replace(/[^A-Z0-9_]/gi, '').toUpperCase().slice(0, 40) || 'EVENT';
    const safeMethod = paymentMethod ? String(paymentMethod).toUpperCase().slice(0, 16) : null;
    const safeCode = errorCode ? String(errorCode).slice(0, 64) : null;
    const safeMsg = errorMessage ? String(errorMessage).slice(0, 280) : null;
    const safeOrder = orderNumber ? String(orderNumber).slice(0, 40) : null;

    await ensureSecuritySchema();
    await sql`
      INSERT INTO checkout_attempts (
        landing_path, origin_source, event_type, payment_method, error_code, error_message, order_number, utm
      ) VALUES (
        ${landing}, ${origin}, ${safeType}, ${safeMethod}, ${safeCode}, ${safeMsg}, ${safeOrder},
        ${cleanUtm ? JSON.stringify(cleanUtm) : null}::jsonb
      )
    `;
    return { ok: true };
  } catch (err) {
    console.warn('[telemetry:attempt] non-fatal:', err.message);
    return { skipped: 'ERROR' };
  }
}

async function shouldSendFailedAlert(dedupeKey, windowSec = 900) {
  try {
    await ensureSecuritySchema();
    const key = `failalert:${String(dedupeKey || 'generic').toLowerCase().replace(/[^a-z0-9_:-]/g, '')}`.slice(0, 160);
    const [row] = await sql`
      INSERT INTO rate_limits (key, count, reset_at)
      VALUES (${key}, 1, now() + make_interval(secs => ${windowSec}))
      ON CONFLICT (key) DO UPDATE SET
        count = CASE WHEN rate_limits.reset_at <= now() THEN 1 ELSE rate_limits.count + 1 END,
        reset_at = CASE WHEN rate_limits.reset_at <= now() THEN now() + make_interval(secs => ${windowSec}) ELSE rate_limits.reset_at END
      RETURNING count
    `;
    return !!(row && Number(row.count) === 1);
  } catch (_) {
    return true;
  }
}

module.exports = {
  isLikelyBotUserAgent,
  normalizeLandingPath,
  normalizeOrigin,
  recordFunnelStep,
  recordCheckoutAttempt,
  shouldSendFailedAlert
};
