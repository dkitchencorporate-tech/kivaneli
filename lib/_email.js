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
const DEFAULT_ADMIN_ALERT_EMAILS = ['beauty@kivaneli.es', 'karc.0194@gmail.com'];

function getAdminAlertRecipients() {
  const extra = String(process.env.ADMIN_ALERT_EMAIL || '')
    .split(/[,;\n]+/)
    .map(s => s.trim().toLowerCase())
    .filter(s => s && s.includes('@'));
  return [...new Set([...DEFAULT_ADMIN_ALERT_EMAILS, ...extra])];
}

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

function sendViaSmtp({ to, subject, html, replyTo }) {
  const transport = getSmtpTransport();
  const normalizedTo = Array.isArray(to) ? to.join(', ') : to;
  const mail = { from: EMAIL_FROM, to: normalizedTo, subject, html };
  if (replyTo) mail.replyTo = replyTo;
  return transport.sendMail(mail);
}

function sendViaResend({ to, subject, html, replyTo }) {
  return new Promise((resolve, reject) => {
    const toList = Array.isArray(to)
      ? to
      : String(to || '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
    const bodyObj = { from: EMAIL_FROM, to: toList, subject, html };
    if (replyTo) bodyObj.reply_to = replyTo;
    const payload = JSON.stringify(bodyObj);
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
<body style="margin:0;padding:0;background-color:#F8FAFC;">
  ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>` : ''}
  <div style="background-color:#F8FAFC;padding:32px 16px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
    <div style="max-width:560px;margin:0 auto;">
      <div style="text-align:center;padding-bottom:22px;">
        <span style="display:inline-block;width:30px;height:30px;line-height:30px;border-radius:8px;background:#0F172A;color:#ffffff;font-weight:900;font-size:15px;vertical-align:middle;margin-right:8px;">K</span><span style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:20px;font-weight:900;letter-spacing:4px;color:#0F172A;vertical-align:middle;">KIVANELI</span>
      </div>
      <div style="background:#ffffff;border-radius:24px;padding:34px 30px;border:1px solid #E2E8F0;box-shadow:0 12px 30px rgba(15,23,42,0.05);">
        ${innerHtml}
      </div>
      <div style="text-align:center;padding-top:24px;font-size:11px;color:#64748B;line-height:1.7;">
        <p style="margin:0 0 4px;">KIVANELI · Envíos 24h desde España con GLS</p>
        <p style="margin:0;">beauty@kivaneli.es · <a href="https://kivaneli.es/tienda" style="color:#0F172A;text-decoration:underline;">kivaneli.es/tienda</a></p>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function badge(text, { bg = '#ECFDF5', color = '#065F46' } = {}) {
  return `<span style="display:inline-block;background:${bg};color:${color};font-size:11px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;padding:6px 14px;border-radius:999px;">${text}</span>`;
}

function ctaButton(href, label) {
  return `<a href="${href}" style="display:inline-block;background:linear-gradient(135deg,#059669,#047857);color:#ffffff;text-decoration:none;padding:14px 30px;border-radius:14px;font-weight:800;font-size:13px;letter-spacing:0.4px;">${label}</a>`;
}

function getComplementaryOffer(order) {
  const txt = `${order?.cross_sell_data?.mainSlug || ''} ${order?.pack_selected || ''}`.toLowerCase();
  if (txt.includes('cepillo') || txt.includes('mascota')) {
    return { category: 'Mascotas', name: 'Bolsas al Vacío (Pack 2)', url: 'https://kivaneli.es/bolsas?utm_source=cross_sell&utm_medium=email&utm_campaign=club10&cross_sell_origen=cepillo-vapor-mascotas', price: '29,99 €' };
  }
  if (txt.includes('percha')) {
    return { category: 'Hogar y Cocina', name: 'Bolsas al Vacío (Pack 2)', url: 'https://kivaneli.es/bolsas?utm_source=cross_sell&utm_medium=email&utm_campaign=club10&cross_sell_origen=perchas-ventosa-pack-2', price: '29,99 €' };
  }
  if (txt.includes('espejo')) {
    return { category: 'Belleza', name: 'Organizador de Maquillaje 2 Cajones', url: 'https://kivaneli.es/organizador?utm_source=cross_sell&utm_medium=email&utm_campaign=club10&cross_sell_origen=espejo-led-recargable', price: '34,99 €' };
  }
  if (txt.includes('organizador') || txt.includes('limpiador')) {
    return { category: 'Belleza', name: 'Espejo LED Recargable', url: 'https://kivaneli.es/espejo?utm_source=cross_sell&utm_medium=email&utm_campaign=club10&cross_sell_origen=organizador-maquillaje-2-cajones', price: '29,99 €' };
  }
  return { category: 'Hogar y Cocina', name: 'Perchas Ventosa (Pack 2)', url: 'https://kivaneli.es/perchas?utm_source=cross_sell&utm_medium=email&utm_campaign=club10&cross_sell_origen=bolsas-vacio-pack-2', price: '29,99 €' };
}

function customerEmailHtml(order) {
  const isCod = order.payment_method === 'COD';
  const isWalletPending = !isCod && order.shipping_status === 'WALLET_INSUFFICIENT';
  const badgeText = isCod
    ? 'Pedido Registrado · Contra Reembolso'
    : (isWalletPending ? 'Pago Recibido · Confirmación en Curso' : 'Pagado con Tarjeta · Confirmado');
  const paymentLine = isCod
    ? 'Pago contra reembolso — pagas 0 € hoy y abonas el importe exacto en efectivo al repartidor de GLS al recibir tu pedido en casa.'
    : (isWalletPending
      ? 'Pagado con tarjeta — hemos recibido tu pago correctamente y estamos completando la confirmación de tu envío. Te avisaremos en cuanto salga.'
      : 'Pagado con tarjeta — tu pago está confirmado y tu pedido se ha validado automáticamente para envío con GLS.');

  const trackingUrl = `https://kivaneli.es/seguimiento.html?order=${encodeURIComponent(order.order_number)}&method=${isCod ? 'COD' : 'CARD'}&email=${encodeURIComponent(order.customer_email)}`;
  const rawFirstName = String(order.customer_name || 'cliente').trim().split(/\s+/)[0] || 'cliente';
  const firstName = escapeHtml(rawFirstName);
  const safeOrderNum = escapeHtml(order.order_number);
  const safePack = escapeHtml(order.pack_selected);
  const safeAddr = escapeHtml(order.customer_address);
  const safeZip = escapeHtml(order.customer_zip);
  const safeCity = escapeHtml(order.customer_city);

  const inner = `
    <div style="text-align:center;margin-bottom:22px;">
      ${badge(badgeText, { bg: '#ECFDF5', color: '#065F46' })}
    </div>
    <h1 style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:22px;font-weight:800;line-height:1.35;color:#0F172A;margin:0 0 10px;text-align:center;">
      Gracias por tu pedido, ${firstName}
    </h1>
    <p style="font-size:13.5px;color:#475569;line-height:1.7;text-align:center;margin:0 0 24px;">
      Tu pedido <strong style="color:#0F172A;">${safeOrderNum}</strong> ${isCod ? 'ha sido registrado y validaremos tus datos para agilizar tu envío con GLS.' : (isWalletPending ? 'está pagado con tarjeta y en confirmación de envío en nuestro centro logístico.' : 'está pagado con tarjeta y ya está en preparación en nuestro centro logístico.')}
    </p>

    <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:18px;padding:20px 22px;margin-bottom:22px;">
      <div style="font-size:10.5px;font-weight:800;letter-spacing:1px;text-transform:uppercase;color:#059669;margin-bottom:10px;">Resumen del pedido</div>
      <table style="width:100%;border-collapse:collapse;font-size:13.5px;color:#0F172A;">
        <tr><td style="padding:5px 0;color:#64748B;">Producto</td><td style="padding:5px 0;text-align:right;font-weight:600;">${safePack}</td></tr>
        <tr><td style="padding:5px 0;color:#64748B;">Forma de pago</td><td style="padding:5px 0;text-align:right;font-weight:600;">${isCod ? 'Contra reembolso (0 € hoy)' : 'Pagado con tarjeta'}</td></tr>
        <tr><td style="padding:5px 0;color:#64748B;">Total</td><td style="padding:5px 0;text-align:right;font-weight:800;font-size:16px;">${money(order.total_amount)}</td></tr>
        <tr><td style="padding:5px 0;color:#64748B;vertical-align:top;">Envío a</td><td style="padding:5px 0;text-align:right;">${safeAddr}<br>${safeZip} ${safeCity}</td></tr>
      </table>
    </div>

    <p style="font-size:13px;color:#475569;line-height:1.7;text-align:center;margin:0 0 24px;">${paymentLine}</p>

    <div style="text-align:center;">
      ${ctaButton(trackingUrl, 'VER SEGUIMIENTO DE MI PEDIDO')}
    </div>

    ${(() => {
      const comp = getComplementaryOffer(order);
      return `
      <div style="margin-top:26px;background:#FAF7F2;border:1px solid #E5E7EB;border-radius:16px;padding:18px 20px;text-align:center;">
        <div style="font-size:10.5px;font-weight:800;letter-spacing:0.8px;text-transform:uppercase;color:#B86B60;margin-bottom:6px;">Recomendación para tu próxima compra</div>
        <div style="font-size:14px;font-weight:800;color:#0F172A;margin-bottom:4px;">${escapeHtml(comp.name)} (${comp.price})</div>
        <p style="font-size:12px;color:#475569;margin:0 0 12px;">Código exclusivo <strong>CLUB10</strong> (-10 % en tu segunda compra · válido 7 días).</p>
        <a href="${comp.url}" style="display:inline-block;background:#0F172A;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:10px;font-size:12px;font-weight:700;">VER PRODUCTO</a>
      </div>`;
    })()}
  `;

  return brandShell(inner, { preheader: `Tu pedido ${safeOrderNum} (${isCod ? 'contra reembolso' : 'pagado con tarjeta'}) está registrado.` });
}

function adminAlertHtml(order) {
  const isCod = order.payment_method === 'COD';
  const safeOrderNum = escapeHtml(order.order_number);
  const safeName = escapeHtml(order.customer_name);
  const safeEmail = escapeHtml(order.customer_email);
  const safePhone = escapeHtml(order.customer_phone || '—');
  const safeAddr = escapeHtml(order.customer_address);
  const safeZip = escapeHtml(order.customer_zip);
  const safeCity = escapeHtml(order.customer_city);
  const safeCoupon = escapeHtml(order.coupon_applied || '—');
  const safePack = escapeHtml(order.pack_selected || '—');

  const inner = `
    <div style="text-align:center;margin-bottom:20px;">
      ${isCod
        ? badge('Nuevo Pedido COD · Pendiente Confirmar', { bg: '#FFF8E1', color: '#B45309' })
        : badge('Nuevo Pedido Tarjeta · Pagado y Confirmado', { bg: '#E8F5E9', color: '#166534' })}
    </div>
    <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#181514;margin:0 0 18px;text-align:center;">
      ${safeOrderNum} · ${money(order.total_amount)}
    </h1>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#181514;">
      <tr><td style="padding:6px 0;color:#6B6560;width:38%;">Clienta</td><td style="padding:6px 0;font-weight:600;">${safeName}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Producto</td><td style="padding:6px 0;font-weight:600;">${safePack}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Email</td><td style="padding:6px 0;">${safeEmail}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Teléfono</td><td style="padding:6px 0;">${safePhone}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;vertical-align:top;">Dirección</td><td style="padding:6px 0;">${safeAddr}, ${safeZip} ${safeCity}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Método de pago</td><td style="padding:6px 0;font-weight:600;">${isCod ? 'Contra reembolso (Confirmar por WhatsApp)' : 'Tarjeta Stripe (Pagado · Auto-confirmado)'}</td></tr>
      <tr><td style="padding:6px 0;color:#6B6560;">Cupón</td><td style="padding:6px 0;">${safeCoupon}</td></tr>
    </table>
    <div style="text-align:center;margin-top:24px;">
      ${ctaButton('https://kivaneli.es/admin', 'ABRIR PANEL DE PEDIDOS')}
    </div>
  `;
  return brandShell(inner);
}

function walletInsufficientAdminHtml({ order, dropeaOrderId, failureMessage, requestedAmount = null, availableAmount = null, shortfallAmount = null }) {
  const safeOrderNum = escapeHtml(order && order.order_number);
  const safeDropeaId = escapeHtml(dropeaOrderId || '—');
  const safeName = escapeHtml(order && order.customer_name);
  const safePack = escapeHtml(order && order.pack_selected);
  const safeMsg = escapeHtml(failureMessage || 'Saldo insuficiente en el monedero de Dropea');
  const recargaTxt = shortfallAmount != null
    ? money(shortfallAmount)
    : (requestedAmount != null ? money(requestedAmount) : 'ver detalle Dropea');

  const inner = `
    <div style="text-align:center;margin-bottom:20px;">
      ${badge('Pendiente de Saldo · Recargar ' + recargaTxt, { bg: '#FEE2E2', color: '#991B1B' })}
    </div>
    <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#991B1B;margin:0 0 14px;text-align:center;">
      Recarga ${recargaTxt} en Dropea para procesar ${safeOrderNum}
    </h1>
    <p style="font-size:13.5px;color:#374151;line-height:1.65;margin:0 0 18px;">
      Pedido <strong>${safeOrderNum}</strong> (${order && order.payment_method === 'COD' ? 'COD' : 'cobrado en Stripe por ' + money(order && order.total_amount)}) está en estado <strong>Pendiente de saldo</strong>. Al cliente se le ha mostrado una confirmación neutra en curso (sin mencionar saldo ni Dropea).
    </p>
    <div style="background:#FEF2F2;border:1px solid #FECACA;border-radius:16px;padding:16px 18px;margin-bottom:18px;font-size:13px;color:#7F1D1D;">
      <strong>Importe exacto a recargar ahora:</strong> ${recargaTxt}${requestedAmount != null ? ` (Coste pedido Dropea: ${money(requestedAmount)}${availableAmount != null ? ` · Saldo disponible: ${money(availableAmount)}` : ''})` : ''}<br>
      <strong>Detalle Dropea:</strong> ${safeMsg}<br>
      <strong>Pedido guardado en Dropea:</strong> #${safeDropeaId} (PENDING, sin datos perdidos).
    </div>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#181514;margin-bottom:20px;">
      <tr><td style="padding:5px 0;color:#6B6560;width:38%;">Clienta</td><td style="padding:5px 0;font-weight:600;">${safeName}</td></tr>
      <tr><td style="padding:5px 0;color:#6B6560;">Producto</td><td style="padding:5px 0;">${safePack}</td></tr>
      <tr><td style="padding:5px 0;color:#6B6560;">Pedido Dropea</td><td style="padding:5px 0;font-weight:700;">#${safeDropeaId} (PENDIENTE DE SALDO)</td></tr>
    </table>
    <p style="font-size:12.5px;color:#4B5563;line-height:1.6;margin:0 0 22px;">
      <strong>Qué hacer ahora (2 pasos):</strong><br>
      1. Recarga <strong>${recargaTxt}</strong> (o más) en tu monedero de Dropea.<br>
      2. Entra en el Panel Admin de Kivaneli y pulsa <strong>«🚀 Procesar ahora»</strong> en el pedido ${safeOrderNum}.
    </p>
    <div style="text-align:center;">
      ${ctaButton('https://kivaneli.es/admin', 'PROCESAR AHORA EN PANEL ADMIN')}
    </div>
  `;
  return brandShell(inner, { preheader: `Pendiente de saldo: recarga ${recargaTxt} en Dropea para procesar ${safeOrderNum}` });
}

function staleCodAlertAdminHtml(staleOrders) {
  const rowsHtml = (staleOrders || []).map((o) => {
    const hours = Math.max(2, Math.floor((Date.now() - new Date(o.created_at).getTime()) / 3600000));
    return `
      <tr style="border-bottom:1px solid #F3F4F6;">
        <td style="padding:8px 6px;font-weight:700;">${escapeHtml(o.order_number)}</td>
        <td style="padding:8px 6px;">${escapeHtml(o.customer_name)}<br><span style="font-size:11px;color:#6B7280;">${escapeHtml(o.customer_phone || '')} · ${escapeHtml(o.customer_city || '')}</span></td>
        <td style="padding:8px 6px;text-align:right;font-weight:700;">${money(o.total_amount)}</td>
        <td style="padding:8px 6px;text-align:right;color:#B91C1C;font-weight:700;">+${hours}h</td>
      </tr>
    `;
  }).join('');

  const inner = `
    <div style="text-align:center;margin-bottom:20px;">
      ${badge('Alerta Ventana GLS 24h · COD +2h', { bg: '#FEF2F2', color: '#B91C1C' })}
    </div>
    <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#181514;margin:0 0 12px;text-align:center;">
      ${(staleOrders || []).length} pedido(s) COD llevan más de 2 horas sin confirmar
    </h1>
    <p style="font-size:13px;color:#4B5563;line-height:1.65;text-align:center;margin:0 0 20px;">
      Confírmalos por WhatsApp y pulsa <strong>Confirmar en Dropea</strong> para no perder el corte de expedición GLS 24h de hoy.
    </p>
    <table style="width:100%;border-collapse:collapse;font-size:12.5px;color:#181514;margin-bottom:22px;">
      <thead>
        <tr style="border-bottom:2px solid #F0DAD5;color:#6B6560;text-align:left;">
          <th style="padding:6px;">Pedido</th>
          <th style="padding:6px;">Cliente</th>
          <th style="padding:6px;text-align:right;">Total</th>
          <th style="padding:6px;text-align:right;">Espera</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="text-align:center;">
      ${ctaButton('https://kivaneli.es/admin', 'CONFIRMAR PEDIDOS AHORA')}
    </div>
  `;
  return brandShell(inner, { preheader: `Tienes ${(staleOrders || []).length} pedidos COD esperando confirmación hace más de 2 horas.` });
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

async function sendOrderConfirmationEmails(order, { skipCustomerEmail = false } = {}) {
  const tasks = [
    sendEmail({
      to: getAdminAlertRecipients(),
      subject: `${order.payment_method === 'COD' ? '🛒 Nuevo pedido COD' : '💳 Pedido TARJETA pagado'} ${order.order_number} — ${money(order.total_amount)}`,
      html: adminAlertHtml(order)
    })
  ];
  const isSynthetic = /^cod-\d+@kivaneli\.es$/i.test(String(order.customer_email || ''));
  if (!skipCustomerEmail && order.customer_email && !isSynthetic) {
    tasks.unshift(
      sendEmail({
        to: order.customer_email,
        subject: order.payment_method === 'COD'
          ? `Tu pedido KIVANELI ${order.order_number} está registrado`
          : `Pago confirmado · Tu pedido KIVANELI ${order.order_number}`,
        html: customerEmailHtml(order)
      })
    );
  }
  await Promise.all(tasks);
  return { sent: true };
}

async function sendWalletInsufficientAlert({ order, dropeaOrderId, failureMessage, requestedAmount = null, availableAmount = null, shortfallAmount = null }) {
  const recarga = shortfallAmount != null ? money(shortfallAmount) : (requestedAmount != null ? money(requestedAmount) : 'saldo');
  await sendEmail({
    to: getAdminAlertRecipients(),
    subject: `⏳ Pendiente de saldo (${recarga}) · Pedido ${order && order.order_number}`,
    html: walletInsufficientAdminHtml({ order, dropeaOrderId, failureMessage, requestedAmount, availableAmount, shortfallAmount })
  });
  return { sent: true };
}

async function sendStaleCodAlert(staleOrders) {
  if (!Array.isArray(staleOrders) || staleOrders.length === 0) return { skipped: true };
  await sendEmail({
    to: getAdminAlertRecipients(),
    subject: `⏰ ${staleOrders.length} pedido(s) COD +2h sin confirmar (ventana GLS 24h)`,
    html: staleCodAlertAdminHtml(staleOrders)
  });
  return { sent: true };
}

function supportInquiryAdminHtml({ id, customerName, customerEmail, productSlug, pagePath, message }) {
  const safeName = escapeHtml(customerName);
  const safeEmail = escapeHtml(customerEmail);
  const safeProduct = escapeHtml(productSlug || 'General / Escaparate');
  const safePage = escapeHtml(pagePath || '/tienda');
  const safeMsg = escapeHtml(message).replace(/\n/g, '<br>');

  const inner = `
    <div style="text-align:center;margin-bottom:20px;">
      ${badge('Nueva Consulta de Soporte #' + escapeHtml(id || ''), { bg: '#EFF6FF', color: '#1D4ED8' })}
    </div>
    <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#181514;margin:0 0 16px;text-align:center;">
      Pregunta de ${safeName}
    </h1>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#181514;margin-bottom:18px;">
      <tr><td style="padding:5px 0;color:#6B6560;width:36%;">Cliente</td><td style="padding:5px 0;font-weight:600;">${safeName}</td></tr>
      <tr><td style="padding:5px 0;color:#6B6560;">Email</td><td style="padding:5px 0;"><a href="mailto:${safeEmail}" style="color:#B86B60;">${safeEmail}</a></td></tr>
      <tr><td style="padding:5px 0;color:#6B6560;">Producto / Página</td><td style="padding:5px 0;font-weight:600;">${safeProduct} (${safePage})</td></tr>
    </table>
    <div style="background:#FAF7F2;border:1px solid #E5E7EB;border-radius:16px;padding:16px 18px;font-size:13.5px;color:#181514;line-height:1.65;margin-bottom:22px;">
      ${safeMsg}
    </div>
    <p style="font-size:12px;color:#6B6560;text-align:center;margin:0 0 18px;">
      Puedes responder directamente a este correo (Reply-To configurado al cliente) o gestionarlo desde el Panel Admin.
    </p>
    <div style="text-align:center;">
      ${ctaButton('https://kivaneli.es/admin', 'VER EN PANEL ADMIN')}
    </div>
  `;
  return brandShell(inner, { preheader: `Nueva consulta de soporte de ${safeName} (${safeProduct})` });
}

async function sendSupportInquiryAlert(inquiry) {
  const safeProd = String(inquiry.productSlug || 'Escaparate').replace(/[\r\n]+/g, '').trim();
  await sendEmail({
    to: getAdminAlertRecipients(),
    replyTo: inquiry.customerEmail,
    subject: `💬 Consulta cliente (${safeProd}) — ${String(inquiry.customerName || '').replace(/[\r\n]+/g, '').trim()}`,
    html: supportInquiryAdminHtml(inquiry)
  });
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

function orderStatusAlertAdminHtml({ eventType, order, rawStatus = '' }) {
  const isDelivered = eventType === 'DELIVERED';
  const safeOrderNum = escapeHtml(order && order.order_number);
  const safePack = escapeHtml((order && order.pack_selected) || 'Pedido KIVANELI');
  const safeName = escapeHtml((order && order.customer_name) || '—');
  const safeCity = escapeHtml([order && order.customer_city, order && order.customer_zip].filter(Boolean).join(' ') || '—');
  const isCod = String((order && order.payment_method) || '').toUpperCase() === 'COD';

  const inner = `
    <div style="text-align:center;margin-bottom:20px;">
      ${isDelivered
        ? badge('Pedido Entregado ✅', { bg: '#ECFDF5', color: '#065F46' })
        : badge('Pedido Rechazado / Cancelado ⚠️', { bg: '#FEF2F2', color: '#991B1B' })}
    </div>
    <h1 style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:20px;color:#0F172A;margin:0 0 16px;text-align:center;">
      ${safeOrderNum} · ${money(order && order.total_amount)}
    </h1>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#0F172A;margin-bottom:22px;">
      <tr><td style="padding:5px 0;color:#64748B;width:36%;">Estado</td><td style="padding:5px 0;font-weight:700;">${isDelivered ? 'DELIVERED (Entregado)' : escapeHtml(rawStatus || (order && order.shipping_status) || 'CANCELLED')}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Producto</td><td style="padding:5px 0;font-weight:600;">${safePack}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Método</td><td style="padding:5px 0;">${isCod ? 'Contra reembolso (COD)' : 'Tarjeta (Stripe)'}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Cliente</td><td style="padding:5px 0;">${safeName} (${safeCity})</td></tr>
    </table>
    <div style="text-align:center;">
      ${ctaButton('https://kivaneli.es/admin', 'VER EN PANEL ADMIN')}
    </div>
  `;
  return brandShell(inner, { preheader: `${isDelivered ? 'Entregado' : 'Rechazado/Cancelado'}: ${safeOrderNum}` });
}

async function sendOrderStatusAlert({ eventType, order, rawStatus = '' }) {
  if (!order || !order.order_number) return { skipped: true };
  const isDelivered = eventType === 'DELIVERED';
  await sendEmail({
    to: getAdminAlertRecipients(),
    subject: `${isDelivered ? '✅ Pedido entregado' : '⚠️ Pedido rechazado/cancelado'} ${order.order_number} — ${money(order.total_amount)}`,
    html: orderStatusAlertAdminHtml({ eventType, order, rawStatus })
  });
  return { sent: true };
}

function followup24hHtml(order) {
  const comp = getComplementaryOffer(order);
  const firstName = escapeHtml(String(order.customer_name || 'cliente').trim().split(/\s+/)[0] || 'cliente');
  const inner = `
    <div style="text-align:center;margin-bottom:18px;">${badge('24h Post-Entrega · KIVANELI', { bg: '#FDF3F1', color: '#B86B60' })}</div>
    <h1 style="font-size:20px;font-weight:800;color:#0F172A;margin:0 0 10px;text-align:center;">¿Te encaja también ${escapeHtml(comp.name)}, ${firstName}?</h1>
    <p style="font-size:13.5px;color:#475569;line-height:1.7;text-align:center;margin:0 0 20px;">
      Esperamos que ya estés disfrutando de tu pedido <strong>${escapeHtml(order.order_number)}</strong>. Para tu segunda compra tienes un <strong>10 % de descuento</strong> con el código <strong>CLUB10</strong> (caduca en 7 días).
    </p>
    <div style="text-align:center;">${ctaButton(comp.url, 'USAR CLUB10 (-10 %)')}</div>
  `;
  return brandShell(inner, { preheader: `Código CLUB10 (-10 %) en ${comp.name} para tu segunda compra.` });
}

function followup72hHtml(order) {
  const comp = getComplementaryOffer(order);
  const firstName = escapeHtml(String(order.customer_name || 'cliente').trim().split(/\s+/)[0] || 'cliente');
  const inner = `
    <div style="text-align:center;margin-bottom:18px;">${badge('Club & Sorteos · ' + escapeHtml(comp.category), { bg: '#ECFDF5', color: '#065F46' })}</div>
    <h1 style="font-size:20px;font-weight:800;color:#0F172A;margin:0 0 10px;text-align:center;">${firstName}, únete al Club de Sorteos KIVANELI</h1>
    <p style="font-size:13.5px;color:#475569;line-height:1.7;text-align:center;margin:0 0 20px;">
      Por ser cliente de <strong>${escapeHtml(comp.category)}</strong> puedes participar gratis en los sorteos mensuales de la tienda con tu pedido <strong>${escapeHtml(order.order_number)}</strong>.
    </p>
    <div style="text-align:center;">${ctaButton('https://kivaneli.es/seguimiento.html?order=' + encodeURIComponent(order.order_number), 'PARTICIPAR EN EL CLUB')}</div>
  `;
  return brandShell(inner, { preheader: `Invitación al Club de Sorteos ${comp.category} KIVANELI.` });
}

async function sendPostDeliveryFollowupEmail({ type, order }) {
  if (!order || !order.customer_email || /^cod-\d+@kivaneli\.es$/i.test(order.customer_email)) {
    return { skipped: true };
  }
  const comp = getComplementaryOffer(order);
  if (type === '24H') {
    return sendEmail({
      to: order.customer_email,
      subject: `¿Te encaja también ${comp.name}? Código CLUB10 (-10 %)`,
      html: followup24hHtml(order)
    });
  }
  return sendEmail({
    to: order.customer_email,
    subject: `Invitación al Club de Sorteos ${comp.category} · KIVANELI`,
    html: followup72hHtml(order)
  });
}

function failedCheckoutAlertAdminHtml({ eventType, orderNumber, product, amount, paymentMethod, reason, utm }) {
  const label = eventType === 'STRIPE_EXPIRED'
    ? 'Sesión Stripe Expirada'
    : (eventType === 'DROPEA_REJECTED' ? 'Pedido COD Rechazado por Transportista' : 'Fallo de Pago con Tarjeta (Stripe)');
  const utmText = utm && typeof utm === 'object'
    ? Object.entries(utm).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(' · ')
    : 'directo';

  const inner = `
    <div style="text-align:center;margin-bottom:20px;">
      ${badge(label, { bg: '#FEF2F2', color: '#991B1B' })}
    </div>
    <h1 style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:20px;color:#0F172A;margin:0 0 14px;text-align:center;">
      ${escapeHtml(orderNumber || 'Intento fallido')} ${amount != null ? '· ' + money(amount) : ''}
    </h1>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#0F172A;margin-bottom:20px;">
      <tr><td style="padding:5px 0;color:#64748B;width:36%;">Evento</td><td style="padding:5px 0;font-weight:700;">${escapeHtml(label)}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Producto</td><td style="padding:5px 0;">${escapeHtml(product || '—')}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Método</td><td style="padding:5px 0;">${escapeHtml(paymentMethod || '—')}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;vertical-align:top;">Motivo</td><td style="padding:5px 0;color:#991B1B;font-weight:600;">${escapeHtml(reason || 'Sin detalle')}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Origen UTM</td><td style="padding:5px 0;">${escapeHtml(utmText)}</td></tr>
    </table>
    <div style="text-align:center;">
      ${ctaButton('https://kivaneli.es/admin', 'REVISAR INTENTOS EN ADMIN')}
    </div>
  `;
  return brandShell(inner, { preheader: `${label}: ${escapeHtml(orderNumber || product || '')}` });
}

async function sendFailedCheckoutAlert({ eventType = 'PAYMENT_FAILED', orderNumber = '', product = '', amount = null, paymentMethod = '', reason = '', utm = null }) {
  const shortTag = eventType === 'DROPEA_REJECTED' ? 'COD rechazado' : (eventType === 'STRIPE_EXPIRED' ? 'Stripe expirado' : 'Fallo pago tarjeta');
  await sendEmail({
    to: getAdminAlertRecipients(),
    subject: `⚠️ ${shortTag}${orderNumber ? ' · ' + orderNumber : ''}${amount != null ? ' — ' + money(amount) : ''}`,
    html: failedCheckoutAlertAdminHtml({ eventType, orderNumber, product, amount, paymentMethod, reason, utm })
  });
  return { sent: true };
}

function firstAttemptAlertAdminHtml({ landingPath, eventType, origin, utm, errorCode, errorMessage }) {
  const isStart = eventType === 'FORM_START';
  const safeLanding = escapeHtml(landingPath || '/tienda');
  const safeEvent = escapeHtml(isStart ? 'Inicio real de formulario (form_start)' : (errorCode || eventType || 'Error en checkout'));
  const safeOrigin = escapeHtml(origin || 'directo');
  const utmText = utm && typeof utm === 'object'
    ? Object.entries(utm).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join(' · ')
    : 'directo';
  const madridTime = new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    dateStyle: 'short',
    timeStyle: 'medium'
  }).format(new Date());

  const inner = `
    <div style="text-align:center;margin-bottom:20px;">
      ${badge(isStart ? 'Primer Intento Real · Sin PII' : 'Error en Checkout · Sin PII', {
        bg: isStart ? '#ECFDF5' : '#FEF2F2',
        color: isStart ? '#065F46' : '#991B1B'
      })}
    </div>
    <h1 style="font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;font-size:20px;color:#0F172A;margin:0 0 14px;text-align:center;">
      Actividad real en ${safeLanding}
    </h1>
    <table style="width:100%;border-collapse:collapse;font-size:13px;color:#0F172A;margin-bottom:20px;">
      <tr><td style="padding:5px 0;color:#64748B;width:36%;">Evento</td><td style="padding:5px 0;font-weight:700;">${safeEvent}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Landing</td><td style="padding:5px 0;font-weight:600;">${safeLanding}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Origen</td><td style="padding:5px 0;">${safeOrigin}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">UTM</td><td style="padding:5px 0;">${escapeHtml(utmText)}</td></tr>
      <tr><td style="padding:5px 0;color:#64748B;">Hora (Madrid)</td><td style="padding:5px 0;">${escapeHtml(madridTime)}</td></tr>
      ${errorMessage ? `<tr><td style="padding:5px 0;color:#64748B;vertical-align:top;">Detalle</td><td style="padding:5px 0;color:#991B1B;font-weight:600;">${escapeHtml(String(errorMessage).slice(0, 280))}</td></tr>` : ''}
    </table>
    <p style="font-size:12px;color:#64748B;text-align:center;margin:0 0 18px;">
      Aviso limitado a 1 correo cada 30 min por landing y tipo de evento. Sin datos personales (PII).
    </p>
    <div style="text-align:center;">
      ${ctaButton('https://kivaneli.es/admin', 'REVISAR EMBUDO EN ADMIN')}
    </div>
  `;
  return brandShell(inner, { preheader: `${safeEvent} en ${safeLanding} (${safeOrigin})` });
}

async function sendFirstAttemptAlert({ landingPath = '/tienda', eventType = 'FORM_START', origin = 'directo', utm = null, errorCode = null, errorMessage = null }) {
  const safeLanding = String(landingPath || '/tienda').replace(/[\r\n]+/g, '').trim();
  const shortEvent = eventType === 'FORM_START'
    ? 'inicio formulario'
    : String(errorCode || 'error checkout').replace(/[\r\n]+/g, '').trim();
  await sendEmail({
    to: getAdminAlertRecipients(),
    subject: `🔔 Intento real en ${safeLanding} (${shortEvent}) · KIVANELI`,
    html: firstAttemptAlertAdminHtml({ landingPath: safeLanding, eventType, origin, utm, errorCode, errorMessage })
  });
  return { sent: true };
}

module.exports = {
  getAdminAlertRecipients,
  sendOrderConfirmationEmails,
  sendWalletInsufficientAlert,
  sendStaleCodAlert,
  sendSupportInquiryAlert,
  sendReferralRewardEmail,
  sendOrderStatusAlert,
  sendFailedCheckoutAlert,
  sendFirstAttemptAlert,
  sendPostDeliveryFollowupEmail,
  sendEmail,
  escapeHtml,
  getComplementaryOffer,
  customerEmailHtml,
  followup24hHtml,
  followup72hHtml,
  adminAlertHtml,
  walletInsufficientAdminHtml,
  staleCodAlertAdminHtml,
  supportInquiryAdminHtml,
  orderStatusAlertAdminHtml,
  referralRewardEmailHtml
};
