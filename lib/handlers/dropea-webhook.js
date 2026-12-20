// Handler: Dropea Logistics Automated Webhook v2 (raw bytes HMAC + event_id idempotency + v2 envelope)

const crypto = require('crypto');
const { sql } = require('../_db');
const { creditReferralIfAny } = require('../_customers');
const { sendReferralRewardEmail, sendOrderStatusAlert } = require('../_email');
const { sendWhatsAppOrderAlert } = require('../_whatsapp');
const { ensureSecuritySchema, readRawBodyBuffer, sendSafeError, timingSafeTextEqual } = require('../_security');

function verifyDropeaSignature(rawBuf, incomingHeader, secret) {
  if (!rawBuf || !incomingHeader || !secret) return false;
  const raw = String(Array.isArray(incomingHeader) ? incomingHeader[0] : incomingHeader).trim();
  if (!raw) return false;

  const expectedBase64 = crypto.createHmac('sha256', String(secret)).update(rawBuf).digest('base64');
  const expectedHex = crypto.createHmac('sha256', String(secret)).update(rawBuf).digest('hex');

  return (
    timingSafeTextEqual(raw, `sha256=${expectedBase64}`) ||
    timingSafeTextEqual(raw, expectedBase64) ||
    timingSafeTextEqual(raw.toLowerCase(), `sha256=${expectedHex}`) ||
    timingSafeTextEqual(raw.toLowerCase(), expectedHex)
  );
}

function mapDropeaStatus(topic, rawStatus) {
  const t = String(topic || '').toLowerCase();
  const s = String(rawStatus || '').toUpperCase();

  if (t === 'issue.resolved' || s === 'RESOLVED') {
    return 'IN_TRANSIT';
  }
  if (
    t === 'issue.created' ||
    t === 'issue.status.changed' ||
    /INCIDENT|EXCEPTION|REVIEW|ERROR|PROBLEM|DAMAGED|LOST/.test(s)
  ) {
    return 'INCIDENT';
  }
  if (t === 'order.cancelled' || /CANCEL|REFUS|RECHAZ|REJECT|RETURNED/.test(s)) {
    return 'CANCELLED';
  }
  if (/ENTREG|DELIVER|COMPLETED|FINISH/.test(s) || s === 'PAID') {
    return 'DELIVERED';
  }
  if (/TRANSIT|ENVIAD|SHIPP|REPART|AWAITING_PICKUP|OUT_FOR_DELIVERY/.test(s)) {
    return 'IN_TRANSIT';
  }
  if (/CONFIRM|PREPAR|PROCESS|PICKING|PACKED/.test(s)) {
    return 'PROCESSING';
  }
  if (s === 'PENDING' || t === 'order.created') {
    return 'PENDING_CONFIRMATION';
  }
  return 'PENDING_CONFIRMATION';
}

async function handler(req, res, rawBodyBuffer) {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }

  const secret = process.env.DROPEA_HMAC_SECRET;
  if (!secret) {
    return sendSafeError(res, new Error('Missing required env var DROPEA_HMAC_SECRET'), 'dropea-webhook:env');
  }

  let recordedId = null;
  try {
    const rawBuf = Buffer.isBuffer(rawBodyBuffer) ? rawBodyBuffer : await readRawBodyBuffer(req);
    const incomingSignature = req.headers['x-dropea-signature'] || req.headers['x-dropea-hmac-sha256'] || '';

    if (!verifyDropeaSignature(rawBuf, incomingSignature, secret)) {
      return res.status(401).json({ success: false, error: 'Invalid or missing Dropea webhook signature' });
    }

    let payload = {};
    const rawText = rawBuf.toString('utf8').trim();
    if (rawText) {
      try {
        payload = JSON.parse(rawText);
      } catch {
        return res.status(400).json({ success: false, error: 'Invalid JSON payload' });
      }
    }

    await ensureSecuritySchema();

    const topic = String(payload.topic || payload.tópico || payload.event || payload.action || 'STATUS_UPDATE').trim();
    const eventId = req.headers['x-dropea-event-id'] || payload.event_id || null;

    if (eventId) {
      const [recorded] = await sql`
        INSERT INTO webhook_events (source, event_id, topic)
        VALUES ('dropea', ${String(eventId)}, ${topic})
        ON CONFLICT (source, event_id) DO NOTHING
        RETURNING event_id
      `;
      if (!recorded) {
        return res.status(200).json({ success: true, duplicate: true });
      }
      recordedId = recorded.event_id;
    }

    const resource = payload.resource && typeof payload.resource === 'object' ? payload.resource : payload;
    const orderNumber = String(
      resource.external_order_id ||
      payload.order_number ||
      payload.id_do_pedido ||
      resource.order_number ||
      payload.reference ||
      ''
    ).trim();
    const dropeaOrderId = resource.id != null
      ? String(resource.id).trim()
      : (payload.resource_id != null ? String(payload.resource_id).trim() : (payload.order_id != null ? String(payload.order_id).trim() : ''));
    const trackingCode = String(
      resource.tracking_number ||
      payload.codigo_rastreio ||
      payload.tracking_id ||
      payload.tracking_number ||
      payload.tracking_code ||
      ''
    ).trim();
    const trackingUrl = resource.tracking_url || payload.tracking_url || null;
    const rawStatus = resource.sub_status || resource.status || payload.novo_status || payload.shipping_status || payload.status || '';
    const normalizedStatus = mapDropeaStatus(topic, rawStatus);

    let targetOrder = null;
    if (orderNumber) {
      [targetOrder] = await sql`
        SELECT order_number, shipping_status, payment_method, payment_status, customer_email, customer_name, customer_city, customer_zip, pack_selected, total_amount, referral_code_used
        FROM orders WHERE order_number = ${orderNumber}
      `;
    }
    if (!targetOrder && dropeaOrderId) {
      [targetOrder] = await sql`
        SELECT order_number, shipping_status, payment_method, payment_status, customer_email, customer_name, customer_city, customer_zip, pack_selected, total_amount, referral_code_used
        FROM orders WHERE dropea_order_id = ${dropeaOrderId}
      `;
    }

    const resolvedOrderNumber = (targetOrder && targetOrder.order_number) || orderNumber || dropeaOrderId;

    await sql`
      INSERT INTO dropea_webhooks_log (event_type, order_number, dropea_tracking_id, shipping_status, payload, processed)
      VALUES (${topic}, ${String(resolvedOrderNumber)}, ${trackingCode}, ${normalizedStatus}, ${JSON.stringify(payload)}::jsonb, true)
    `;

    let effectiveStatus = normalizedStatus;
    if (targetOrder) {
      if (targetOrder.shipping_status === 'DELIVERED' && topic.toLowerCase() === 'issue.resolved') {
        effectiveStatus = 'DELIVERED';
      }

      await sql`
        UPDATE orders
        SET shipping_status = ${effectiveStatus},
            payment_status = CASE
              WHEN ${effectiveStatus} = 'DELIVERED' AND payment_method = 'COD' THEN 'PAID'
              ELSE payment_status
            END,
            tracking_code = COALESCE(${trackingCode || null}, tracking_code),
            tracking_url = COALESCE(${trackingUrl ? String(trackingUrl) : null}, tracking_url),
            dropea_order_id = COALESCE(dropea_order_id, ${dropeaOrderId || null}),
            updated_at = now()
        WHERE order_number = ${targetOrder.order_number}
      `;

      if (effectiveStatus === 'DELIVERED') {
        await sql`
          UPDATE customer_digital_access
          SET is_unlocked = true,
              unlocked_at = now(),
              payment_status = CASE WHEN payment_method = 'COD' THEN 'PAID' ELSE payment_status END,
              guides_unlocked = '["1_Guia_Diario_Ritual_30_Dias_KIVANELI.pdf","2_Guia_Secretos_Fitocosmetica_KIVANELI.pdf","3_Guia_Protocolo_Mirada_Radiante_KIVANELI.pdf"]'::jsonb
          WHERE order_id = ${targetOrder.order_number}
        `;

        if (targetOrder.referral_code_used) {
          try {
            const referralCredit = await creditReferralIfAny({
              referralCodeUsed: targetOrder.referral_code_used,
              buyerEmail: targetOrder.customer_email,
              orderNumber: targetOrder.order_number
            });
            if (referralCredit && referralCredit.referrerEmail) {
              await sendReferralRewardEmail({
                to: referralCredit.referrerEmail,
                referrerName: referralCredit.referrerName,
                rewardCode: referralCredit.rewardCode,
                orderNumber: targetOrder.order_number
              });
            }
          } catch (refErr) {
            console.error('COD referral reward error (non-fatal):', refErr.message);
          }
        }
      }

      if (effectiveStatus !== targetOrder.shipping_status && (effectiveStatus === 'DELIVERED' || effectiveStatus === 'CANCELLED' || effectiveStatus === 'INCIDENT')) {
        const alertType = effectiveStatus === 'DELIVERED' ? 'DELIVERED' : 'REJECTED';
        Promise.allSettled([
          sendOrderStatusAlert({ eventType: alertType, order: targetOrder, rawStatus }),
          sendWhatsAppOrderAlert({ eventType: alertType, order: targetOrder, rawStatus })
        ]).catch(() => {});
      }
    }

    return res.status(200).json({
      success: true,
      signature_valid: true,
      topic,
      normalized_status: effectiveStatus,
      order_number: resolvedOrderNumber,
      message: `Dropea webhook processed successfully for order ${resolvedOrderNumber}`
    });
  } catch (error) {
    if (recordedId) {
      await sql`DELETE FROM webhook_events WHERE source = 'dropea' AND event_id = ${recordedId}`.catch(() => {});
    }
    return sendSafeError(res, error, 'dropea-webhook');
  }
}

handler.verifyDropeaSignature = verifyDropeaSignature;
handler.mapDropeaStatus = mapDropeaStatus;
module.exports = handler;
