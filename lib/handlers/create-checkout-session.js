// Handler: Create a Stripe Checkout Session for card payments (supports both /checkout.html and COD landings with -2 EUR incentive)

const Stripe = require('stripe');
const { sql } = require('../_db');
const { generateOrderNumber } = require('../_dropea');
const { computeAuthoritativeOrder } = require('../_pricing');
const { applyCors, enforceRateLimit, ensureSecuritySchema, sendSafeError } = require('../_security');
const { recordFunnelStep, recordCheckoutAttempt } = require('../_telemetry');

const SITE_URL = process.env.SITE_URL || 'https://kivaneli.es';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+ ()-]{7,20}$/;
const SPANISH_ZIP_RE = /^(?:0[1-9]|[1-4]\d|5[0-2])\d{3}$/;
const EXCLUDED_ZIP_RE = /^(?:35|38|51|52)/;
const ALLOWED_LANDING_PATHS = new Set(['/bolsas', '/cepillo', '/perchas', '/espejo', '/organizador', '/limpiador']);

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

function resolveBaseUrl() {
  if (process.env.VERCEL_ENV === 'preview' && process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return SITE_URL;
}

function getStripeClient() {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error('Missing required env var STRIPE_SECRET_KEY');
  }
  return new Stripe(process.env.STRIPE_SECRET_KEY);
}

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'POST, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method Not Allowed' });

  try {
    const body = req.body || {};

    if (body.website) {
      return res.status(200).json({ success: true, order_number: 'KV-000000', checkout_url: null });
    }

    await enforceRateLimit(req, res, 'order_stripe', 10, 600);
    await ensureSecuritySchema();

    let priced;
    try {
      priced = await computeAuthoritativeOrder(body.items, body.coupon_applied, {
        paymentMethod: 'CARD',
        customerEmail: String(body.customer_email || body.email || '').toLowerCase().trim(),
        customerPhone: String(body.customer_phone || body.phone || '').trim(),
        bumpOrigin: body.bump_origin || null
      });
    } catch (pricingErr) {
      pricingErr.statusCode = 400;
      throw pricingErr;
    }

    const isLandingOrder = !!priced.isCodLanding;

    // Pre-checkout guard for COD landings: active by default; only blocks if admin explicitly paused it.
    if (isLandingOrder) {
      const [cardCfgRow] = await sql`SELECT value FROM site_settings WHERE key = 'cod_landings_card_config'`;
      const cardCfg = (cardCfgRow && cardCfgRow.value && typeof cardCfgRow.value === 'object') ? cardCfgRow.value : {};
      if (cardCfg.enabled === false) {
        await recordCheckoutAttempt({
          landingPath: body.return_path || '/tienda',
          eventType: 'CARD_PAUSED',
          paymentMethod: 'CARD',
          errorCode: 'CARD_UNAVAILABLE_WALLET',
          errorMessage: 'Pago con tarjeta pausado por administrador/saldo',
          utm: body.utm || null,
          referer: (req.headers && req.headers.referer) || '',
          skipBotCheck: true
        });
        return res.status(409).json({
          success: false,
          code: 'CARD_UNAVAILABLE_WALLET',
          error: 'El pago con tarjeta no está disponible en este momento. Puedes finalizar tu pedido ahora mismo contra reembolso (0 € hoy, pagas al recibir) sin volver a escribir tus datos.'
        });
      }
    }

    const customerName = String(body.customer_name || body.name || '').trim();
    const rawEmail = String(body.customer_email || body.email || '').toLowerCase().trim();
    const customerPhoneRaw = String(body.customer_phone || body.phone || '').trim();
    const customerAddress = String(body.customer_address || body.address || '').trim();
    const customerZip = String(body.customer_zip || body.zip || '').replace(/\s+/g, '').trim();
    const customerCity = String(body.customer_city || body.city || '').trim();
    const customerProvince = String(body.customer_province || body.province || '').trim();
    const utm = sanitizeUtm(body.utm);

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
        error: 'Lo sentimos, de momento no realizamos envíos a Canarias, Ceuta ni Melilla (solo Península y Baleares).'
      });
    }
    if (!customerCity || customerCity.length < 2) {
      return res.status(400).json({ success: false, error: 'Introduce tu ciudad o localidad.' });
    }
    if (isLandingOrder && (!customerProvince || customerProvince.length < 2)) {
      return res.status(400).json({ success: false, error: 'Selecciona o introduce tu provincia.' });
    }

    if (!Number.isFinite(priced.total) || priced.total < 0.50) {
      return res.status(400).json({
        success: false,
        error: 'El importe mínimo para pago con tarjeta es 0,50 €. Revisa los productos o el cupón aplicado.'
      });
    }

    const hasRealEmail = EMAIL_RE.test(rawEmail);
    const phoneDigits = customerPhone.replace(/\D+/g, '').slice(-9);
    const customerEmail = hasRealEmail ? rawEmail : `cod-${phoneDigits}@kivaneli.es`;

    const [recentCompleted] = await sql`
      SELECT count(*)::int AS n FROM orders
      WHERE (customer_email = ${customerEmail} OR customer_phone = ${customerPhone})
        AND payment_status <> 'PENDING_STRIPE'
        AND created_at > now() - interval '10 minutes'
    `;
    if (recentCompleted && recentCompleted.n >= 3) {
      return res.status(429).json({ success: false, error: 'Demasiados pedidos en poco tiempo. Inténtalo de nuevo en unos minutos.' });
    }

    const [recentStripeAttempts] = await sql`
      SELECT count(*)::int AS n FROM orders
      WHERE (customer_email = ${customerEmail} OR customer_phone = ${customerPhone})
        AND payment_status = 'PENDING_STRIPE'
        AND created_at > now() - interval '10 minutes'
    `;
    if (recentStripeAttempts && recentStripeAttempts.n >= 8) {
      return res.status(429).json({ success: false, error: 'Demasiados intentos de pago con tarjeta seguidos. Espera unos minutos e inténtalo de nuevo.' });
    }

    const stripe = getStripeClient();
    const orderNumber = generateOrderNumber();
    const firstItem = priced.items[0] || {};
    const defaultPackLabel = firstItem.displayName
      ? `${firstItem.quantity}x ${firstItem.displayName}${priced.cardDiscount ? ' (Ahorro 2 € tarjeta)' : ''}`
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
      dropea_variant_id: firstItem.dropeaVariantId || body.dropea_variant_id || 32674,
      coupon_applied: priced.appliedCoupon,
      referral_code_used: body.referral_code_used || null,
      notes: body.notes || (isLandingOrder ? `Landing TARJETA (-2 €) ${firstItem.id} · Prov: ${customerProvince}` : 'Pedido Tarjeta desde Tienda Oficial KIVANELI')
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
        ${orderRecord.items_count}, ${orderRecord.total_amount}, 'CARD', 'PENDING_STRIPE',
        'AWAITING_PAYMENT', ${orderRecord.dropea_variant_id}, ${orderRecord.coupon_applied},
        ${orderRecord.referral_code_used}, ${orderRecord.notes}, ${JSON.stringify(priced.items)}::jsonb,
        ${utm ? JSON.stringify(utm) : null}::jsonb, ${crossSellData ? JSON.stringify(crossSellData) : null}::jsonb
      )
    `;

    await sql`
      INSERT INTO customer_digital_access (
        order_id, customer_email, customer_name, payment_method, payment_status, is_unlocked
      ) VALUES (
        ${orderNumber}, ${orderRecord.customer_email}, ${orderRecord.customer_name}, 'CARD', 'PENDING_STRIPE', false
      )
    `;

    const baseUrl = resolveBaseUrl();
    const rawReturnPath = String(body.return_path || '').trim().replace(/\.html$/i, '');
    const landingReturnPath = isLandingOrder && ALLOWED_LANDING_PATHS.has(rawReturnPath) ? rawReturnPath : null;

    const successUrl = landingReturnPath
      ? `${baseUrl}${landingReturnPath}?stripe_success=1&order=${encodeURIComponent(orderNumber)}&total=${priced.total.toFixed(2)}&qty=${orderRecord.items_count}${hasRealEmail ? `&email=${encodeURIComponent(orderRecord.customer_email)}` : ''}`
      : `${baseUrl}/checkout.html?stripe_success=1&order=${encodeURIComponent(orderNumber)}&email=${encodeURIComponent(orderRecord.customer_email)}`;

    const cancelUrl = landingReturnPath
      ? `${baseUrl}${landingReturnPath}?stripe_cancelled=1&order=${encodeURIComponent(orderNumber)}`
      : `${baseUrl}/checkout.html?stripe_cancelled=1&order=${encodeURIComponent(orderNumber)}`;

    const sessionParams = {
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'eur',
          product_data: { name: orderRecord.pack_selected || 'Pedido KIVANELI' },
          unit_amount: Math.round(priced.total * 100)
        },
        quantity: 1
      }],
      metadata: {
        order_number: orderNumber,
        is_cod_landing: isLandingOrder ? '1' : '0',
        marketing_consent: body.marketing_consent === true ? '1' : '0'
      },
      success_url: successUrl,
      cancel_url: cancelUrl
    };
    if (hasRealEmail) {
      sessionParams.customer_email = orderRecord.customer_email;
    }

    const session = await stripe.checkout.sessions.create(sessionParams);

    return res.status(200).json({
      success: true,
      order_number: orderNumber,
      total_amount: priced.total,
      card_discount: priced.cardDiscount || 0,
      checkout_url: session.url
    });
  } catch (error) {
    recordFunnelStep({
      landingPath: (req.body && req.body.return_path) || '/tienda',
      utm: (req.body && req.body.utm) || null,
      referer: (req.headers && req.headers.referer) || '',
      step: 'checkout_err',
      skipBotCheck: true
    }).catch(() => {});
    recordCheckoutAttempt({
      landingPath: (req.body && req.body.return_path) || '/tienda',
      eventType: 'CHECKOUT_API_ERR',
      paymentMethod: 'CARD',
      errorCode: String(error.statusCode || error.code || 'STRIPE_INIT_ERR'),
      errorMessage: error.message || 'Error iniciando Stripe Checkout',
      utm: (req.body && req.body.utm) || null,
      referer: (req.headers && req.headers.referer) || '',
      skipBotCheck: true
    }).catch(() => {});
    return sendSafeError(res, error, 'create-checkout-session');
  }
};
