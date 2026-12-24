// Instant WhatsApp order alerts for Alex & Elisabet via Meta WhatsApp Cloud API.
// Sends alerts on: NEW_ORDER (COD or Card), DELIVERED, and REJECTED (cancelled/refused/incident).
// If WHATSAPP_CLOUD_TOKEN or WHATSAPP_PHONE_NUMBER_ID is not configured yet, safely no-ops
// (logs a notice) while email alerts in lib/_email.js continue firing immediately.

const { sql } = require('./_db');

const DEFAULT_ELISABET_PHONE = '34623550119';

function normalizeWaPhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) return digits.slice(2);
  if (digits.length === 9 && /^[6789]/.test(digits)) return '34' + digits;
  return digits;
}

function parseRecipients(rawCsv) {
  const list = String(rawCsv || '')
    .split(/[,;\n]+/)
    .map(normalizeWaPhone)
    .filter(Boolean);
  if (!list.length) return [DEFAULT_ELISABET_PHONE];
  return [...new Set(list)];
}

async function getWhatsAppConfig() {
  let dbCfg = {};
  try {
    const [row] = await sql`SELECT value FROM site_settings WHERE key = 'whatsapp_alerts_config'`;
    if (row && row.value && typeof row.value === 'object') dbCfg = row.value;
  } catch (_) {}

  const token = String(process.env.WHATSAPP_CLOUD_TOKEN || dbCfg.WHATSAPP_CLOUD_TOKEN || '').trim();
  const phoneNumberId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || dbCfg.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const recipients = parseRecipients(process.env.WHATSAPP_ALERT_PHONES || dbCfg.WHATSAPP_ALERT_PHONES || DEFAULT_ELISABET_PHONE);
  const templateName = String(process.env.WHATSAPP_TEMPLATE_NAME || dbCfg.WHATSAPP_TEMPLATE_NAME || '').trim();
  return { token, phoneNumberId, recipients, templateName };
}

function formatEur(n) {
  return parseFloat(n || 0).toFixed(2).replace('.', ',') + ' €';
}

function buildAlertText({ eventType, order, rawStatus = '' }) {
  const isCod = String(order.payment_method || '').toUpperCase() === 'COD';
  const methodLabel = isCod ? 'Contra reembolso (COD)' : 'Tarjeta (Stripe pagado)';
  const amount = formatEur(order.total_amount);
  const product = order.pack_selected || 'Pedido KIVANELI';
  const city = [order.customer_city, order.customer_zip].filter(Boolean).join(' ');

  if (eventType === 'DELIVERED') {
    return [
      `✅ *PEDIDO ENTREGADO — KIVANELI*`,
      `Pedido: *${order.order_number}*`,
      `Producto: ${product}`,
      `Importe: *${amount}* (${methodLabel})`,
      city ? `Destino: ${city}` : null,
      `Panel: https://kivaneli.es/admin`
    ].filter(Boolean).join('\n');
  }

  if (eventType === 'REJECTED') {
    return [
      `⚠️ *PEDIDO RECHAZADO / CANCELADO — KIVANELI*`,
      `Pedido: *${order.order_number}* (${rawStatus || order.shipping_status || 'CANCELLED'})`,
      `Producto: ${product}`,
      `Importe: *${amount}* (${methodLabel})`,
      city ? `Destino: ${city}` : null,
      `Revisar en Admin: https://kivaneli.es/admin`
    ].filter(Boolean).join('\n');
  }

  if (eventType === 'PAYMENT_FAILED') {
    return [
      `⚠️ *INTENTO FALLIDO DE PAGO / PEDIDO — KIVANELI*`,
      `Pedido: *${order.order_number}*`,
      `Producto: ${product}`,
      `Importe: *${amount}* (${methodLabel})`,
      rawStatus ? `Motivo: ${rawStatus}` : null,
      `Revisar en Admin: https://kivaneli.es/admin`
    ].filter(Boolean).join('\n');
  }

  return [
    `🛒 *NUEVO PEDIDO — KIVANELI*`,
    `Pedido: *${order.order_number}*`,
    `Producto: ${product}`,
    `Importe: *${amount}*`,
    `Método: *${methodLabel}*`,
    order.customer_name ? `Cliente: ${order.customer_name}${city ? ' · ' + city : ''}` : null,
    `Confirmar en Admin: https://kivaneli.es/admin`
  ].filter(Boolean).join('\n');
}

async function sendWhatsAppOrderAlert({ eventType = 'NEW_ORDER', order, rawStatus = '' }) {
  if (!order || !order.order_number) return { skipped: true, reason: 'MISSING_ORDER' };

  const cfg = await getWhatsAppConfig();
  if (!cfg.token || !cfg.phoneNumberId) {
    console.warn(`[WhatsApp Alert] Skipped ${eventType} (${order.order_number}): WHATSAPP_CLOUD_TOKEN / WHATSAPP_PHONE_NUMBER_ID not configured.`);
    return { skipped: true, reason: 'WHATSAPP_API_NOT_CONFIGURED' };
  }

  const textBody = buildAlertText({ eventType, order, rawStatus });
  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.phoneNumberId)}/messages`;

  const results = await Promise.allSettled(cfg.recipients.map(async (to) => {
    const payload = cfg.templateName
      ? {
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          template: {
            name: cfg.templateName,
            language: { code: 'es' },
            components: [
              {
                type: 'body',
                parameters: [
                  { type: 'text', text: String(order.order_number) },
                  { type: 'text', text: String(order.pack_selected || 'Pedido KIVANELI').slice(0, 80) },
                  { type: 'text', text: formatEur(order.total_amount) },
                  { type: 'text', text: String(order.payment_method || 'COD') }
                ]
              }
            ]
          }
        }
      : {
          messaging_product: 'whatsapp',
          to,
          type: 'text',
          text: { preview_url: false, body: textBody }
        };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`WA HTTP ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
    }
    return { to, ok: true, id: json.messages && json.messages[0] && json.messages[0].id };
  }));

  return { sent: true, results };
}

module.exports = {
  DEFAULT_ELISABET_PHONE,
  getWhatsAppConfig,
  buildAlertText,
  sendWhatsAppOrderAlert
};
