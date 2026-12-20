// Shared daytime (>2h) stale COD confirmation alert helper (GLS 24h shipping cutoff guard).
// Kept separate from admin-actions.js so public/read handlers don't load @vercel/blob.

const { sql } = require('./_db');
const { sendStaleCodAlert, sendPostDeliveryFollowupEmail } = require('./_email');
const { ensureSecuritySchema } = require('./_security');

function getMadridHour(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid',
    hour: 'numeric',
    hour12: false
  }).formatToParts(date);
  const hourPart = parts.find(p => p.type === 'hour');
  return hourPart ? parseInt(hourPart.value, 10) % 24 : 12;
}

function isMadridDaytime(date = new Date()) {
  const h = getMadridHour(date);
  return h >= 8 && h < 21; // 08:00–20:59 horario diurno España
}

async function checkStaleCodOrders({ force = false, now = new Date() } = {}) {
  if (!force && !isMadridDaytime(now)) {
    return { skipped: true, reason: 'outside_daytime_hours', notified: 0, orders: [] };
  }

  await ensureSecuritySchema();
  const staleRows = await sql`
    SELECT order_number, customer_name, customer_phone, customer_city, pack_selected, total_amount, dropea_order_id, created_at
    FROM orders
    WHERE payment_method = 'COD'
      AND shipping_status = 'PENDING_CONFIRMATION'
      AND created_at < now() - interval '2 hours'
      AND stale_alert_sent_at IS NULL
    ORDER BY created_at ASC
    LIMIT 25
  `;

  if (!staleRows || staleRows.length === 0) {
    return { skipped: false, notified: 0, orders: [] };
  }

  const orderNumbers = staleRows.map(r => r.order_number);
  const claimed = await sql`
    UPDATE orders
    SET stale_alert_sent_at = now()
    WHERE order_number = ANY(${orderNumbers})
      AND stale_alert_sent_at IS NULL
    RETURNING order_number
  `;
  const claimedSet = new Set((claimed || []).map(r => r.order_number));
  const toNotify = staleRows.filter(r => claimedSet.has(r.order_number));

  if (toNotify.length > 0) {
    try {
      await sendStaleCodAlert(toNotify);
    } catch (err) {
      console.error('Stale COD alert email error (non-fatal):', err.message);
    }
  }

  return { skipped: false, notified: toNotify.length, orders: toNotify.map(r => r.order_number) };
}

async function checkPostDeliveryFollowups() {
  await ensureSecuritySchema();
  const rows24 = await sql`
    SELECT order_number, customer_name, customer_email, pack_selected, cross_sell_data
    FROM orders
    WHERE shipping_status = 'DELIVERED'
      AND followup_24h_sent_at IS NULL
      AND updated_at < now() - interval '24 hours'
      AND customer_email IS NOT NULL
      AND customer_email NOT LIKE 'cod-%@kivaneli.es'
    ORDER BY updated_at ASC
    LIMIT 10
  `;
  for (const r of rows24) {
    const [claimed] = await sql`
      UPDATE orders SET followup_24h_sent_at = now()
      WHERE order_number = ${r.order_number} AND followup_24h_sent_at IS NULL
      RETURNING order_number
    `;
    if (claimed) {
      await sendPostDeliveryFollowupEmail({ type: '24H', order: r }).catch(() => {});
    }
  }

  const rows72 = await sql`
    SELECT order_number, customer_name, customer_email, pack_selected, cross_sell_data
    FROM orders
    WHERE shipping_status = 'DELIVERED'
      AND followup_72h_sent_at IS NULL
      AND updated_at < now() - interval '72 hours'
      AND customer_email IS NOT NULL
      AND customer_email NOT LIKE 'cod-%@kivaneli.es'
    ORDER BY updated_at ASC
    LIMIT 10
  `;
  for (const r of rows72) {
    const [claimed] = await sql`
      UPDATE orders SET followup_72h_sent_at = now()
      WHERE order_number = ${r.order_number} AND followup_72h_sent_at IS NULL
      RETURNING order_number
    `;
    if (claimed) {
      await sendPostDeliveryFollowupEmail({ type: '72H', order: r }).catch(() => {});
    }
  }
  return { sent24: rows24.length, sent72: rows72.length };
}

module.exports = { getMadridHour, isMadridDaytime, checkStaleCodOrders, checkPostDeliveryFollowups };
