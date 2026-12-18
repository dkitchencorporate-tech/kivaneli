// Handler: Create a Stripe Checkout Session for card payments

const Stripe = require('stripe');
const { sql } = require('../_db');
const { generateOrderNumber } = require('../_dropea');
const { computeAuthoritativeOrder } = require('../_pricing');
const { applyCors, enforceRateLimit, sendSafeError } = require('../_security');

const SITE_URL = process.env.SITE_URL || 'https://kivaneli.es';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+ ()-]{7,20}$/;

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
    const stripe = getStripeClient();
    const body = req.body || {};

    if (body.website) {
      return res.status(200).json({ success: true, order_number: 'KV-000000', checkout_url: null });
    }

    await enforceRateLimit(req, res, 'order_stripe', 10, 600);

    const customerName = String(body.customer_name || '').trim();
    const customerEmail = String(body.customer_email || '').toLowerCase().trim();
    const customerPhone = String(body.customer_phone || '').trim();
    const customerAddress = String(body.customer_address || '').trim();
    const customerZip = String(body.customer_zip || '').replace(/\s+/g, '').trim();
    const customerCity = String(body.customer_city || '').trim();

    if (!customerName || customerName.length < 3) {
      return res.status(400).json({ success: false, error: 'Nombre inválido' });
    }
    if (!EMAIL_RE.test(customerEmail)) {
      return res.status(400).json({ success: false, error: 'Email inválido' });
    }
    if (!PHONE_RE.test(customerPhone)) {
      return res.status(400).json({ success: false, error: 'Teléfono inválido' });
    }
    if (!customerAddress || customerAddress.length < 5) {
      return res.status(400).json({ success: false, error: 'Dirección inválida' });
    }
    if (!/^\d{5}$/.test(customerZip)) {
      return res.status(400).json({ success: false, error: 'Código postal inválido (debe tener 5 dígitos)' });
    }
    if (!customerCity || customerCity.length < 2) {
      return res.status(400).json({ success: false, error: 'Ciudad requerida' });
    }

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

    let priced;
    try {
      priced = await computeAuthoritativeOrder(body.items, body.coupon_applied);
    } catch (pricingErr) {
      pricingErr.statusCode = 400;
      throw pricingErr;
    }

    if (!Number.isFinite(priced.total) || priced.total < 0.50) {
      return res.status(400).json({
        success: false,
        error: 'El importe mínimo para pago con tarjeta es 0,50 €. Revisa los productos o el cupón aplicado.'
      });
    }

    const orderNumber = generateOrderNumber();
    const orderRecord = {
      order_number: orderNumber,
      customer_name: customerName,
      customer_email: customerEmail,
      customer_phone: customerPhone,
      customer_address: customerAddress,
      customer_zip: customerZip,
      customer_city: customerCity,
      pack_selected: body.pack_selected || '',
      items_count: priced.items.reduce((acc, i) => acc + i.quantity, 0),
      total_amount: priced.total,
      coupon_applied: priced.appliedCoupon,
      referral_code_used: body.referral_code_used || null
    };

    await sql`
      INSERT INTO orders (
        order_number, customer_name, customer_email, customer_phone, customer_address,
        customer_zip, customer_city, pack_selected, items_count, total_amount,
        payment_method, payment_status, shipping_status, coupon_applied, referral_code_used, cart_items
      ) VALUES (
        ${orderRecord.order_number}, ${orderRecord.customer_name}, ${orderRecord.customer_email},
        ${orderRecord.customer_phone}, ${orderRecord.customer_address}, ${orderRecord.customer_zip},
        ${orderRecord.customer_city}, ${orderRecord.pack_selected}, ${orderRecord.items_count},
        ${orderRecord.total_amount}, 'CARD', 'PENDING_STRIPE', 'AWAITING_PAYMENT',
        ${orderRecord.coupon_applied}, ${orderRecord.referral_code_used}, ${JSON.stringify(priced.items)}::jsonb
      )
    `;

    await sql`
      INSERT INTO customer_digital_access (
        order_id, customer_email, customer_name, payment_method, payment_status, is_unlocked
      ) VALUES (
        ${orderNumber}, ${orderRecord.customer_email}, ${orderRecord.customer_name}, 'CARD', 'PENDING_STRIPE', false
      )
    `;

    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      customer_email: orderRecord.customer_email,
      line_items: [{
        price_data: {
          currency: 'eur',
          product_data: { name: orderRecord.pack_selected || 'Pedido KIVANELI' },
          unit_amount: Math.round(priced.total * 100)
        },
        quantity: 1
      }],
      metadata: { order_number: orderNumber },
      success_url: `${SITE_URL}/checkout.html?stripe_success=1&order=${orderNumber}&email=${encodeURIComponent(orderRecord.customer_email)}`,
      cancel_url: `${SITE_URL}/checkout.html?stripe_cancelled=1&order=${orderNumber}`
    });

    return res.status(200).json({ success: true, order_number: orderNumber, checkout_url: session.url });
  } catch (error) {
    return sendSafeError(res, error, 'create-checkout-session');
  }
};
