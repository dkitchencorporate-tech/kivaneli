// Server-side Meta Conversions API (CAPI) dispatcher for KIVANELI.
// Fires Lead on COD orders and Purchase ONLY on confirmed Stripe card payments,
// using deterministic event_id ('lead_<order>' / 'purchase_<order>') for pixel deduplication.

const crypto = require('crypto');
const { sql } = require('./_db');
const { getClientIp } = require('./_security');

const DEFAULT_META_PIXEL_ID = '1420543999945424';
const SITE_URL = process.env.SITE_URL || 'https://kivaneli.es';

function sha256Norm(val) {
  const s = String(val || '').trim().toLowerCase();
  if (!s) return undefined;
  return crypto.createHash('sha256').update(s).digest('hex');
}

function normPhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return undefined;
  const full = digits.length === 9 ? '34' + digits : digits;
  return sha256Norm(full);
}

async function getMetaCapiCredentials() {
  let cfg = {};
  try {
    const [row] = await sql`SELECT value FROM site_settings WHERE key = 'pixel_config'`;
    if (row && row.value && typeof row.value === 'object') {
      cfg = row.value;
    }
  } catch (_) {}

  const pixelId = String(cfg.META_PIXEL_ID || process.env.META_PIXEL_ID || DEFAULT_META_PIXEL_ID).trim();
  const accessToken = String(process.env.META_CAPI_TOKEN || cfg.META_CAPI_TOKEN || '').trim();
  return { pixelId, accessToken };
}

async function sendMetaConversionEvent({ eventName, order, contentIds = [], sourceUrl = null, req = null }) {
  if (!eventName || !order || !order.order_number) {
    return { skipped: true, reason: 'MISSING_ORDER_OR_EVENT' };
  }

  const { pixelId, accessToken } = await getMetaCapiCredentials();
  if (!pixelId || !accessToken) {
    console.warn(`[Meta CAPI] Skipped ${eventName} for ${order.order_number}: META_CAPI_TOKEN not configured.`);
    return { skipped: true, reason: 'NO_META_CAPI_TOKEN', pixelId };
  }

  const fullName = String(order.customer_name || '').trim();
  const parts = fullName ? fullName.split(/\s+/) : [];
  const fn = parts[0] || '';
  const ln = parts.length > 1 ? parts.slice(1).join(' ') : '';

  const emailRaw = String(order.customer_email || '').trim().toLowerCase();
  const isSyntheticEmail = /^cod-\d+@kivaneli\.es$/i.test(emailRaw);

  const userData = {
    country: [sha256Norm('es')]
  };
  if (emailRaw && !isSyntheticEmail) userData.em = [sha256Norm(emailRaw)];
  const phHash = normPhone(order.customer_phone);
  if (phHash) userData.ph = [phHash];
  if (fn) userData.fn = [sha256Norm(fn)];
  if (ln) userData.ln = [sha256Norm(ln)];
  if (order.customer_city) userData.ct = [sha256Norm(order.customer_city)];
  if (order.customer_zip) userData.zp = [sha256Norm(order.customer_zip)];

  if (req && req.headers) {
    const ip = getClientIp(req);
    if (ip && ip !== 'unknown') userData.client_ip_address = ip;
    if (req.headers['user-agent']) userData.client_user_agent = String(req.headers['user-agent']).slice(0, 500);
  }

  const eventPrefix = eventName === 'Purchase' ? 'purchase_' : 'lead_';
  const payload = {
    data: [
      {
        event_name: eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventPrefix + String(order.order_number),
        action_source: 'website',
        event_source_url: sourceUrl || `${SITE_URL}/seguimiento.html`,
        user_data: userData,
        custom_data: {
          currency: 'EUR',
          value: Number(parseFloat(order.total_amount || 0).toFixed(2)),
          order_id: String(order.order_number),
          content_ids: Array.isArray(contentIds) && contentIds.length ? contentIds : [String(order.pack_selected || 'kivaneli')],
          content_type: 'product'
        }
      }
    ]
  };

  const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(pixelId)}/events?access_token=${encodeURIComponent(accessToken)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.warn(`[Meta CAPI] HTTP ${res.status} for ${eventName} (${order.order_number}):`, JSON.stringify(data).slice(0, 300));
    return { ok: false, status: res.status, data };
  }
  return { ok: true, status: res.status, events_received: data.events_received || 1 };
}

module.exports = {
  DEFAULT_META_PIXEL_ID,
  getMetaCapiCredentials,
  sendMetaConversionEvent
};
