// Handler: COD order creation (card payments go through create-checkout-session + stripe-webhook)

const crypto = require('crypto');
const { sql } = require('../_db');
const { resolveDropeaLineItems, sendAndResolveDropeaOrder, generateOrderNumber } = require('../_dropea');
const { upsertCustomer, incrementCouponUse } = require('../_customers');
const { computeAuthoritativeOrder } = require('../_pricing');
const { sendOrderConfirmationEmails } = require('../_email');
const { applyCors, enforceRateLimit, ensureSecuritySchema, sendSafeError } = require('../_security');
const { checkStaleCodOrders } = require('../_stale-cod');
const { sendMetaConversionEvent } = require('../_meta-capi');
const { sendWhatsAppOrderAlert } = require('../_whatsapp');
const { sendFailedCheckoutAlert } = require('../_email');
const { recordFunnelStep, recordCheckoutAttempt, shouldSendFailedAlert } = require('../_telemetry');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+ ()-]{7,20}$/;
const SPANISH_ZIP_RE = /^(?:0[1-9]|[1-4]\d|5[0-2])\d{3}$/;
const EXCLUDED_ZIP_RE = /^(?:35|38|51|52)/;

function normalizeSpanishPhone(raw) {
  const digits = String(raw || '').replace(/\D+/g, '');
  let clean = digits;
  if (clean.startsWith('0034')) clean = clean.slice(4);
  else if (clean.startsWith('34') && clean.length === 11) clean = clean.slice(2);
  if (/^[6789]\d{8}$/.test(clean)) return '+34' + clean;
  return null;
}

function sanitizeUtm(rawUtm) {
  if (!rawUtm || typeof rawUtm !== 'object') return null;
  const out = {};
  for (const k of ['source', 'medium', 'campaign', 'content', 'term']) {
    const v = rawUtm[k];
    if (typeof v === 'string' && v.trim()) {
      out[k] = v.trim().slice(0, 120);
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'POST, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method Not Allowed' });

  try {
    const body = req.body || {};

    if (body.website) {
      return res.status(200).json({ success: true, order_number: 'KV-000000', message: 'Pedido recibido.' });
    }

    await enforceRateLimit(req, res, 'order_cod', 10, 600);
    await ensureSecuritySchema();

    const customerName = String(body.customer_name || body.name || '').trim();
    const rawEmail = String(body.customer_email || body.email || '').toLowerCase().trim();
    const customerPhoneRaw = String(body.customer_phone || body.phone || '').trim();
    const customerAddress = String(body.customer_address || body.address || '').trim();
    const customerZip = String(body.customer_zip || body.zip || '').replace(/\s+/g, '').trim();
    const customerCity = String(body.customer_city || body.city || '').trim();
    const customerProvince = String(body.customer_province || body.province || '').trim();
    const utm = sanitizeUtm(body.utm);

    let priced;
    try {
      priced = await computeAuthoritativeOrder(body.items, body.coupon_applied, {
        paymentMethod: 'COD',
        customerEmail: rawEmail,
        customerPhone: customerPhoneRaw,
        bumpOrigin: body.bump_origin || (utm && utm.source === 'cross_sell' ? utm.content : null)
      });
    } catch (pricingErr) {
      await recordCheckoutAttempt({
        landingPath: (body.items && body.items[0] && body.items[0].id ? '/' + String(body.items[0].id).split('-')[0] : '/tienda'),
        eventType: 'CHECKOUT_API_ERR',
        paymentMethod: 'COD',
        errorCode: 'PRICING_ERROR',
        errorMessage: pricingErr.message,
        utm,
        referer: (req.headers && req.headers.referer) || '',
        userAgent: (req.headers && req.headers['user-agent']) || ''
      });
      pricingErr.statusCode = 400;
      throw pricingErr;
    }

    const isLandingOrder = !!priced.isCodLanding;

    if (!customerName || customerName.length < 3) {
      return res.status(400).json({ success: false, error: 'Introduce tu nombre y apellidos (mínimo 3 caracteres).' });
    }
    if (!PHONE_RE.test(customerPhoneRaw)) {
      return res.status(400).json({ success: false, error: 'Teléfono inválido. Introduce un número español de 9 dígitos.' });
    }
    const normalizedPhone = normalizeSpanishPhone(customerPhoneRaw);
    if (isLandingOrder && !normalizedPhone) {
      return res.status(400).json({ success: false, error: 'Introduce un teléfono español válido de 9 dígitos (empezando por 6, 7, 8 o 9).' });
    }
    const customerPhone = normalizedPhone || customerPhoneRaw;

    if (!isLandingOrder && !EMAIL_RE.test(rawEmail)) {
      return res.status(400).json({ success: false, error: 'Email inválido' });
    }
    if (rawEmail && !EMAIL_RE.test(rawEmail)) {
      return res.status(400).json({ success: false, error: 'El email introducido no tiene un formato válido.' });
    }
    if (!customerAddress || customerAddress.length < 5) {
      return res.status(400).json({ success: false, error: 'Introduce tu dirección completa (calle, número y piso/puerta).' });
    }
    if (!SPANISH_ZIP_RE.test(customerZip)) {
      return res.status(400).json({ success: false, error: 'Código postal español inválido (debe tener 5 dígitos entre 01000 y 52999).' });
    }
    if (EXCLUDED_ZIP_RE.test(customerZip)) {
      return res.status(400).json({
        success: false,
        error: 'Lo sentimos, de momento no realizamos envíos contra reembolso a Canarias, Ceuta ni Melilla (solo Península y Baleares).'
      });
    }
    if (!customerCity || customerCity.length < 2) {
      return res.status(400).json({ success: false, error: 'Introduce tu ciudad o localidad.' });
    }
    if (isLandingOrder && (!customerProvince || customerProvince.length < 2)) {
      return res.status(400).json({ success: false, error: 'Selecciona o introduce tu provincia.' });
    }

    const hasRealEmail = EMAIL_RE.test(rawEmail);
    const phoneDigits = customerPhone.replace(/\D+/g, '').slice(-9);
    const customerEmail = hasRealEmail ? rawEmail : `cod-${phoneDigits}@kivaneli.es`;

    const [recent] = await sql`
      SELECT count(*)::int AS n FROM orders
      WHERE (customer_email = ${customerEmail} OR customer_phone = ${customerPhone})
        AND payment_status <> 'PENDING_STRIPE'
        AND created_at > now() - interval '10 minutes'
    `;
    if (recent && recent.n >= 3) {
      return res.status(429).json({ success: false, error: 'Demasiados pedidos en poco tiempo. Inténtalo de nuevo en unos minutos.' });
    }

    const orderNumber = generateOrderNumber();
    const firstItem = priced.items[0] || {};
    const defaultPackLabel = firstItem.displayName
      ? `${firstItem.quantity}x ${firstItem.displayName}`
      : 'Pedido KIVANELI';

    const orderRecord = {
      order_number: orderNumber,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone,
      customer_address: customerAddress,
      customer_zip: customerZip,
      customer_city: customerCity,
      customer_province: customerProvince || customerCity,
      pack_selected: body.pack_selected || body.pack || defaultPackLabel,
      items_count: priced.items.reduce((acc, i) => acc + i.quantity, 0),
      total_amount: priced.total,
      payment_method: 'COD',
      payment_status: 'PENDING_COD',
      shipping_status: 'PROCESSING',
      dropea_variant_id: firstItem.dropeaVariantId || body.dropea_variant_id || 32674,
      coupon_applied: priced.appliedCoupon,
      referral_code_used: body.referral_code_used || null,
      utm,
      notes: body.notes || (isLandingOrder ? `Landing COD ${firstItem.id} · Prov: ${customerProvince}` : 'Pedido desde Tienda Oficial KIVANELI')
    };

    const crossSellData = priced.crossSell || null;

    await sql`
      INSERT INTO orders (
        order_number, customer_name, customer_email, customer_phone, customer_address,
        customer_zip, customer_city, customer_province, pack_selected, items_count, total_amount,
        payment_method, payment_status, shipping_status, dropea_variant_id,
        coupon_applied, referral_code_used, notes, cart_items, utm, cross_sell_data
      ) VALUES (
        ${orderRecord.order_number}, ${orderRecord.customer_name}, ${orderRecord.customer_email},
        ${orderRecord.customer_phone}, ${orderRecord.customer_address}, ${orderRecord.customer_zip},
        ${orderRecord.customer_city}, ${orderRecord.customer_province}, ${orderRecord.pack_selected},
        ${orderRecord.items_count}, ${orderRecord.total_amount}, ${orderRecord.payment_method},
        ${orderRecord.payment_status}, ${orderRecord.shipping_status}, ${orderRecord.dropea_variant_id},
        ${orderRecord.coupon_applied}, ${orderRecord.referral_code_used}, ${orderRecord.notes},
        ${JSON.stringify(priced.items)}::jsonb, ${utm ? JSON.stringify(utm) : null}::jsonb,
        ${crossSellData ? JSON.stringify(crossSellData) : null}::jsonb
      )
    `;

    const accessToken = crypto.randomBytes(16).toString('hex');
    await sql`
      INSERT INTO customer_digital_access (
        order_id, customer_email, customer_name, access_token, payment_method,
        payment_status, is_unlocked, unlocked_at, guides_unlocked
      ) VALUES (
        ${orderNumber}, ${orderRecord.customer_email}, ${orderRecord.customer_name}, ${accessToken},
        ${orderRecord.payment_method}, ${orderRecord.payment_status}, false, null, '[]'::jsonb
      )
    `;

    const splitBumpOrder = !!(crossSellData && crossSellData.hasBump && !crossSellData.sameSupplier && priced.items.length === 2);
    const mainItemsForDropea = splitBumpOrder ? [priced.items[0]] : priced.items;
    const mainTargetTotal = splitBumpOrder ? priced.items[0].price : orderRecord.total_amount;
    const lineItems = await resolveDropeaLineItems(mainItemsForDropea, { ...orderRecord, total_amount: mainTargetTotal });
    const { dropeaOrderId, dropeaRes } = await sendAndResolveDropeaOrder({ ...orderRecord, total_amount: mainTargetTotal }, lineItems);
    let dropeaStatus = 'SYNC_PENDING';

    if (splitBumpOrder && dropeaOrderId != null) {
      const bumpItem = priced.items[1];
      const bumpOrderNum = `${orderNumber}-BUMP`;
      const bumpLineItems = await resolveDropeaLineItems([bumpItem], { ...orderRecord, order_number: bumpOrderNum, total_amount: bumpItem.price });
      const bumpDispatch = await sendAndResolveDropeaOrder({ ...orderRecord, order_number: bumpOrderNum, total_amount: bumpItem.price }, bumpLineItems).catch(() => null);
      if (bumpDispatch && bumpDispatch.dropeaOrderId != null) {
        crossSellData.linked_order_number = bumpOrderNum;
        crossSellData.linked_dropea_order_id = String(bumpDispatch.dropeaOrderId);
        await sql`
          UPDATE orders SET cross_sell_data = ${JSON.stringify(crossSellData)}::jsonb, updated_at = now()
          WHERE order_number = ${orderNumber}
        `;
      }
    }

    if (dropeaOrderId != null) {
      dropeaStatus = 'SYNCED_PENDING_CONFIRMATION';
      const createdData = (dropeaRes && dropeaRes.data && dropeaRes.data.data) || null;
      const expenses = (createdData && createdData.expenses_breakdown) || null;
      const estProfit = (createdData && createdData.estimated_profit != null) ? Number(createdData.estimated_profit) : null;
      const expJson = expenses ? JSON.stringify(expenses) : null;

      await sql`
        UPDATE orders
        SET dropea_order_id = ${String(dropeaOrderId)},
            shipping_status = 'PENDING_CONFIRMATION',
            estimated_profit = COALESCE(${estProfit}, estimated_profit),
            dropea_cost_required = 0,
            dropea_expenses = COALESCE(${expJson}::jsonb, dropea_expenses),
            updated_at = now()
        WHERE order_number = ${orderNumber}
      `;
    } else if (dropeaRes && (dropeaRes.status === 400 || dropeaRes.status === 422)) {
      await sql`
        UPDATE orders SET shipping_status = 'DROPEA_REJECTED', updated_at = now()
        WHERE order_number = ${orderNumber}
      `;
      const rejectLanding = firstItem && firstItem.id ? '/' + String(firstItem.id).split('-')[0] : '/tienda';
      const rejectReason = (dropeaRes.data && (dropeaRes.data.message || dropeaRes.data.error)) || `Dropea HTTP ${dropeaRes.status}`;
      await Promise.all([
        recordFunnelStep({ landingPath: rejectLanding, utm, referer: (req.headers && req.headers.referer) || '', step: 'checkout_err', skipBotCheck: true }),
        recordCheckoutAttempt({
          landingPath: rejectLanding,
          eventType: 'DROPEA_REJECTED',
          paymentMethod: 'COD',
          errorCode: `DROPEA_${dropeaRes.status}`,
          errorMessage: String(rejectReason).slice(0, 240),
          orderNumber,
          utm,
          referer: (req.headers && req.headers.referer) || '',
          skipBotCheck: true
        })
      ]);
      shouldSendFailedAlert(`dropea:${phoneDigits}`).then((ok) => {
        if (!ok) return;
        sendFailedCheckoutAlert({
          eventType: 'DROPEA_REJECTED',
          orderNumber,
          product: orderRecord.pack_selected,
          amount: orderRecord.total_amount,
          paymentMethod: 'COD',
          reason: String(rejectReason).slice(0, 200),
          utm
        }).catch(() => {});
        sendWhatsAppOrderAlert({ eventType: 'PAYMENT_FAILED', order: orderRecord, rawStatus: `Rechazo transportista (${dropeaRes.status})` }).catch(() => {});
      }).catch(() => {});
      return res.status(422).json({
        success: false,
        error: 'No pudimos validar tu envío con el transportista. Revisa calle, código postal y teléfono e inténtalo de nuevo sin perder tus datos.'
      });
    }

    let referralCode = null;
    try {
      referralCode = await upsertCustomer({
        email: orderRecord.customer_email,
        name: orderRecord.customer_name,
        phone: orderRecord.customer_phone,
        city: orderRecord.customer_city,
        orderAmount: orderRecord.total_amount
      });
      if (orderRecord.coupon_applied) {
        await incrementCouponUse(orderRecord.coupon_applied);
      }
    } catch (custErr) {
      console.error('Customer/coupon tracking error (non-fatal):', custErr.message);
    }

    try {
      if (hasRealEmail) {
        await sendOrderConfirmationEmails(orderRecord);
      } else {
        const { sendEmail, adminAlertHtml, getAdminAlertRecipients } = require('../_email');
        await sendEmail({
          to: getAdminAlertRecipients(),
          subject: `🛒 Nuevo pedido COD ${orderRecord.order_number} — ${parseFloat(orderRecord.total_amount || 0).toFixed(2).replace('.', ',')} €`,
          html: adminAlertHtml(orderRecord)
        });
      }
    } catch (emailErr) {
      console.error('Order email error (non-fatal):', emailErr.message);
    }

    // Non-blocking daytime sweep for any older COD orders waiting >2h
    checkStaleCodOrders().catch(() => {});

    // Instant WhatsApp alert to Alex & Elisabet (non-blocking)
    sendWhatsAppOrderAlert({ eventType: 'NEW_ORDER', order: orderRecord }).catch(() => {});
    const successLanding = firstItem && firstItem.id ? '/' + String(firstItem.id).split('-')[0] : '/tienda';
    recordFunnelStep({ landingPath: successLanding, utm, referer: (req.headers && req.headers.referer) || '', step: 'lead_cod', skipBotCheck: true }).catch(() => {});

    // Server-side Meta Conversions API: Lead event ONLY if visitor granted marketing consent
    if (body.marketing_consent === true) {
      sendMetaConversionEvent({
        eventName: 'Lead',
        order: orderRecord,
        contentIds: priced.items.map(i => i.id),
        sourceUrl: (req.headers && req.headers.referer) || undefined,
        req
      }).catch(() => {});
    }

    return res.status(200).json({
      success: true,
      order_number: orderNumber,
      dropea_order_id: dropeaOrderId,
      dropea_sync_status: dropeaStatus,
      payment_method: 'COD',
      is_baleares: customerZip.startsWith('07'),
      digital_access_unlocked: false,
      dropea_response: (dropeaRes && (dropeaRes.data || dropeaRes.error)) || null,
      referral_code: referralCode,
      referral_credit_issued: false,
      referral_reward_deferred: !!orderRecord.referral_code_used,
      total_amount: priced.total,
      message: 'Pedido contra reembolso transmitido con éxito.'
    });
  } catch (error) {
    return sendSafeError(res, error, 'dropea-order');
  }
};
