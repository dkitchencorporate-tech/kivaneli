// Shared transactional email sender. Two interchangeable transports:
//   1. SMTP (nodemailer) — use the corporate mailbox directly (e.g. Arsys-hosted
//      beauty@kivaneli.es), no third-party account or domain verification needed.
//   2. Resend REST API — fallback if SMTP isn't configured.
// Whichever is configured first (SMTP takes priority) is used. With neither configured,
// this silently no-ops (logs a warning) instead of throwing, so order creation always works.

const https = require('https');
let nodemailer;
try { nodemailer = require('nodemailer'); } catch (e) { nodemailer = null; }

const RESEND_API_KEY = process.env.RESEND_API_KEY;

// SMTP settings for a regular mailbox (Arsys or any other host). Get the exact host/port
// from the hosting panel's "Configuración de correo" — Arsys typically uses the domain's
// own mail server (e.g. mail.kivaneli.es or smtp.arsys.es) on port 587 (STARTTLS) or 465 (SSL).
const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '587', 10);
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_SECURE = process.env.SMTP_SECURE === 'true' || SMTP_PORT === 465;

const EMAIL_FROM = process.env.EMAIL_FROM || SMTP_USER || 'KIVANELI <beauty@kivaneli.es>';
const ADMIN_ALERT_EMAIL = process.env.ADMIN_ALERT_EMAIL || 'beauty@kivaneli.es';

let smtpTransportCache = null;
function getSmtpTransport() {
  if (!nodemailer || !SMTP_HOST || !SMTP_USER || !SMTP_PASS) return null;
  if (!smtpTransportCache) {
    smtpTransportCache = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE, // true = SSL (465), false = STARTTLS (587)
      auth: { user: SMTP_USER, pass: SMTP_PASS }
    });
  }
  return smtpTransportCache;
}

function sendViaSmtp({ to, subject, html }) {
  const transport = getSmtpTransport();
  return transport.sendMail({ from: EMAIL_FROM, to, subject, html });
}

function sendViaResend({ to, subject, html }) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({ from: EMAIL_FROM, to: Array.isArray(to) ? to : [to], subject, html });
    const req = https.request(
      {
        hostname: 'api.resend.com',
        path: '/emails',
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${RESEND_API_KEY}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload)
        }
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => { body += chunk; });
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(JSON.parse(body || '{}'));
          } else {
            reject(new Error(`Resend ${res.statusCode}: ${body}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

// Single entry point every caller uses — picks whichever transport is configured.
async function sendEmail(opts) {
  if (getSmtpTransport()) return sendViaSmtp(opts);
  if (RESEND_API_KEY) return sendViaResend(opts);
  console.warn('Sin transporte de email configurado (SMTP_* o RESEND_API_KEY) — email omitido:', opts.subject);
  return { skipped: true };
}

function money(n) {
  return parseFloat(n || 0).toFixed(2).replace('.', ',') + ' €';
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Shared brand shell — mirrors the visual language already used across the site
// (index.html/checkout.html): ivory background, obsidian text, rose-gradient accents,
// Cinzel-style serif wordmark treatment (web-safe fallback since email clients don't
// reliably load Google Fonts), a rounded white card, and a consistent footer.
function brandShell(innerHtml, { preheader = '' } = {}) {
  return `
<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#FAF7F2;">
  ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>` : ''}
  <div style="background-color:#FAF7F2;padding:32px 16px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;">
      <div style="text-align:center;padding-bottom:22px;">
        <span style="font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:700;letter-spacing:5px;color:#181514;">KIVANELI<span style="color:#D48B80;">.</span></span>
      </div>
      <div style="background:#ffffff;border-radius:28px;padding:36px 32px;border:1px solid #F0DAD5;box-shadow:0 12px 30px rgba(24,21,20,0.06);">
        ${innerHtml}
      </div>
      <div style="text-align:center;padding-top:26px;font-size:11px;color:#A89E97;line-height:1.7;">
        <p style="margin:0 0 6px;">KIVANELI · Maison Botanique de Cuidado Personal</p>
        <p style="margin:0;">beauty@kivaneli.es</p>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function badge(text, { bg = '#FDF2F4', color = '#B86B60' } = {}) {
  return `<span style="display:inline-block;background:${bg};color:${color};font-size:11px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;padding:6px 14px;border-radius:999px;">${text}</span>`;
}

function ctaButton(href, label) {
  return `<a href="${href}" style="display:inline-block;background:linear-gradient(135deg,#D48B80,#B86B60);color:#ffffff;text-decoration:none;padding:14px 30px;border-radius:14px;font-weight:700;font-size:13px;letter-spacing:0.3px;">${label}</a>`;
}

function customerEmailHtml(order) {
  const isCod = order.payment_method === 'COD';
  const paymentLine = isCod
    ? 'Pago contra reembolso — abonas en efectivo al repartidor cuando recibas tu pedido en la puerta de casa.'
    : 'Pago con tarjeta confirmado — no necesitas hacer nada más, tu pedido ya está en preparación.';

  const trackingUrl = `https://kivaneli.es/seguimiento.html?order=${encodeURIComponent(order.order_number)}&email=${encodeURIComponent(order.customer_email)}`;
  const rawFirstName = String(order.customer_name || 'clienta').trim().split(/\s+/)[0] || 'clienta';
  const firstName = escapeHtml(rawFirstName);
  const safeOrderNum = escapeHtml(order.order_number);
  const safePack = escapeHtml(order.pack_selected);
  const safeAddr = escapeHtml(order.customer_address);
  const safeZip = escapeHtml(order.customer_zip);
  const safeCity = escapeHtml(order.customer_city);

  const inner = `
    <div style="text-align:center;margin-bottom:22px;">
      ${badge('Pedido Confirmado', { bg: '#E8F5E9', color: '#2E7D32' })}
    </div>
    <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:1.35;color:#181514;margin:0 0 10px;text-align:center;">
      Gracias por tu pedido, ${firstName}
    </h1>
    <p style="font-size:13.5px;color:#6B6560;line-height:1.7;text-align:center;margin:0 0 26px;">
      Tu pedido <strong style="color:#181514;">${safeOrderNum}</strong> ya está en preparación en nuestro centro logístico.
    </p>

    <div style="background:#FAF7F2;border:1px solid #F0DAD5;border-radius:20px;padding:22px 24px;margin-bottom:22px;">
      <div style="font-size:10.5px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#B86B60;margin-bottom:10px;">Resumen del pedido</div>
      <table style="width:100%;border-collapse:collapse;font-size:13.5px;color:#181514;">
        <tr><td style="padding:5px 0;color:#6B6560;">Producto</td><td style="padding:5px 0;text-align:right;font-weight:600;">${safePack}</td></tr>
        <tr><td style="padding:5px 0;color:#6B6560;">Total</td><td style="padding:5px 0;text-align:right;font-weight:800;font-size:16px;">${money(order.total_amount)}</td></tr>
        <tr><td style="padding:5px 0;color:#6B6560;vertical-align:top;">Envío a</td><td style="padding:5px 0;text-align:right;">${safeAddr}<br>${safeZip} ${safeCity}</td></tr>
      </table>
    </div>

    <p style="font-size:13px;color:#6B6560;line-height:1.7;text-align:center;margin:0 0 26px;">${paymentLine}</p>

    <div style="text-align:center;">
      ${ctaButton(trackingUrl, 'SEGUIR MI PEDIDO')}
    </div>
  `;

  return brandShell(inner, { preheader: `Tu pedido ${safeOrderNum} está confirmado y en preparación.` });
}

function adminAlertHtml(order) {
  const safeOrderNum = escapeHtml(order.order_number);
  const safeName = escapeHtml(order.customer_name);
  const safeEmail = escapeHtml(order.customer_email);
  const safePhone = escapeHtml(order.customer_phone || '—');
  const safeAddr = escapeHtml(order.customer_address);
  const safeZip = escapeHtml(order.customer_zip);
  const safeCity = escapeHtml(order.customer_city);
  const safeCoupon = escapeHtml(order.coupon_applied || '—');

  const inner = `
    <div style="text-align:center;margin-bottom:20px;">
      ${badge('Nuevo Pedido', { bg: '#FDF2F4', color: '#C9184A' })}
    </div>
    <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#181514;margin:0 0 18px;text-align:center;">
      ${safeOrderNum} · ${money(order.total_amount)}
    </h1>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#181514;">
      <tr><td style="padding:6px 0;color:#6B6560;width:38%;">Clienta</td><td style="padding:6px 0;font-weight:600;">${safeName}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Email</td><td style="padding:6px 0;">${safeEmail}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Teléfono</td><td style="padding:6px 0;">${safePhone}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;vertical-align:top;">Dirección</td><td style="padding:6px 0;">${safeAddr}, ${safeZip} ${safeCity}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Método de pago</td><td style="padding:6px 0;font-weight:600;">${order.payment_method === 'COD' ? 'Contrareembolso' : 'Tarjeta'}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Cupón</td><td style="padding:6px 0;">${safeCoupon}</td></tr>
    </table>
    <div style="text-align:center;margin-top:24px;">
      ${ctaButton('https://kivaneli.es/admin', 'ABRIR PANEL DE PEDIDOS')}
    </div>
  `;
  return brandShell(inner);
}

function referralRewardEmailHtml({ referrerName, rewardCode, orderNumber }) {
  const rawFirst = String(referrerName || 'Embajadora').trim().split(/\s+/)[0] || 'Embajadora';
  const safeFirst = escapeHtml(rawFirst);
  const safeCode = escapeHtml(rewardCode);
  const safeOrderNum = escapeHtml(orderNumber || '');

  const inner = `
    <div style="text-align:center;margin-bottom:22px;">
      ${badge('Club Amigas · Recompensa 15 €', { bg: '#F3E8FF', color: '#6B21A8' })}
    </div>
    <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:22px;line-height:1.35;color:#181514;margin:0 0 12px;text-align:center;">
      ¡Enhorabuena, ${safeFirst}! Has ganado 15&nbsp;€
    </h1>
    <p style="font-size:13.5px;color:#6B6560;line-height:1.7;text-align:center;margin:0 0 24px;">
      Una amiga ha completado su pedido${safeOrderNum ? ` (<strong style="color:#181514;">${safeOrderNum}</strong>)` : ''} gracias a tu recomendación en KIVANELI.
    </p>

    <div style="background:#FAF7F2;border:2px dashed #D48B80;border-radius:20px;padding:22px 24px;margin-bottom:24px;text-align:center;">
      <div style="font-size:10.5px;font-weight:700;letter-spacing:1.2px;text-transform:uppercase;color:#B86B60;margin-bottom:8px;">Tu código personal de 15 €</div>
      <div style="font-family:'Courier New',Courier,monospace;font-size:22px;font-weight:800;letter-spacing:2px;color:#181514;background:#ffffff;padding:12px 18px;border-radius:12px;border:1px solid #F0DAD5;display:inline-block;">
        ${safeCode}
      </div>
      <p style="font-size:12px;color:#6B6560;margin:12px 0 0;line-height:1.6;">
        Válido para un solo uso en tu próxima compra (sin importe mínimo).
      </p>
    </div>

    <div style="text-align:center;">
      ${ctaButton('https://kivaneli.es/catalogo.html', 'USAR MIS 15 € EN LA TIENDA')}
    </div>
  `;

  return brandShell(inner, {
    preheader: `Tu código personal de 15 € es ${safeCode} — ¡gracias por recomendar KIVANELI!`
  });
}

async function sendOrderConfirmationEmails(order) {
  await Promise.all([
    sendEmail({ to: order.customer_email, subject: `Tu pedido KIVANELI ${order.order_number} está confirmado`, html: customerEmailHtml(order) }),
    sendEmail({ to: ADMIN_ALERT_EMAIL, subject: `🛒 Nuevo pedido ${order.order_number} — ${money(order.total_amount)}`, html: adminAlertHtml(order) })
  ]);
  return { sent: true };
}

async function sendReferralRewardEmail({ to, referrerName, rewardCode, orderNumber }) {
  if (!to || !rewardCode) return { skipped: true };
  const cleanCode = String(rewardCode).replace(/[\r\n]+/g, '').trim();
  await sendEmail({
    to,
    subject: `🎁 ¡Has ganado 15 € en KIVANELI! Tu código: ${cleanCode}`,
    html: referralRewardEmailHtml({ referrerName, rewardCode: cleanCode, orderNumber })
  });
  return { sent: true };
}

module.exports = {
  sendOrderConfirmationEmails,
  sendReferralRewardEmail,
  sendEmail,
  escapeHtml,
  customerEmailHtml,
  adminAlertHtml,
  referralRewardEmailHtml
};
