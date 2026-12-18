// Handler: Stripe payment confirmation webhook (raw Buffer signature + event.id idempotency)

const Stripe = require('stripe');
const { sql } = require('../_db');
const { dispatchOrderToDropea } = require('../_dropea');
const { upsertCustomer, creditReferralIfAny, incrementCouponUse } = require('../_customers');
const { sendOrderConfirmationEmails, sendReferralRewardEmail } = require('../_email');
const { ensureSecuritySchema, readRawBodyBuffer, sendSafeError } = require('../_security');

function getStripeConfig() {
  const STRIPE_SECRET_KEY = process.env.STRIPE_SECRET_KEY;
  const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
  if (!STRIPE_SECRET_KEY || !STRIPE_WEBHOOK_SECRET) {
    throw new Error('Missing required env vars: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET');
  }
  return { stripe: new Stripe(STRIPE_SECRET_KEY), webhookSecret: STRIPE_WEBHOOK_SECRET };
}

module.exports = async (req, res, rawBodyBuffer) => {
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method Not Allowed' });

  let stripe;
  let webhookSecret;
  try {
    ({ stripe, webhookSecret } = getStripeConfig());
  } catch (cfgErr) {
    return sendSafeError(res, cfgErr, 'stripe-webhook:env');
  }

  let event;
  try {
    const rawBuf = Buffer.isBuffer(rawBodyBuffer) ? rawBodyBuffer : await readRawBodyBuffer(req);
    const signature = req.headers['stripe-signature'];
    event = stripe.webhooks.constructEvent(rawBuf, signature, webhookSecret);
  } catch (err) {
    console.error('Stripe webhook signature verification failed:', err.message);
    return res.status(401).json({ success: false, error: 'Invalid Stripe signature' });
  }

  let recordedId = null;
  try {
    await ensureSecuritySchema();

    const [recorded] = await sql`
      INSERT INTO webhook_events (source, event_id, topic)
      VALUES ('stripe', ${String(event.id)}, ${String(event.type || '')})
      ON CONFLICT (source, event_id) DO NOTHING
      RETURNING event_id
    `;
    if (!recorded) {
      return res.status(200).json({ success: true, received: true, duplicate: true });
    }
    recordedId = recorded.event_id;

    if (event.type === 'checkout.session.completed') {
      const session = event.data && event.data.object ? event.data.object : {};
      const orderNumber = session.metadata && session.metadata.order_number;

      if (orderNumber) {
        const [updatedOrder] = await sql`
          UPDATE orders
          SET payment_status = 'COMPLETED', shipping_status = 'PROCESSING', updated_at = now()
          WHERE order_number = ${orderNumber} AND payment_status <> 'COMPLETED'
          RETURNING *
        `;
        if (!updatedOrder) {
          return res.status(200).json({ success: true, received: true, duplicate: true });
        }

        await sql`
          UPDATE customer_digital_access
          SET is_unlocked = true,
              unlocked_at = now(),
              payment_status = 'COMPLETED',
              guides_unlocked = '["1_Guia_Diario_Ritual_30_Dias_KIVANELI.pdf","2_Guia_Secretos_Fitocosmetica_KIVANELI.pdf","3_Guia_Protocolo_Mirada_Radiante_KIVANELI.pdf"]'::jsonb
          WHERE order_id = ${orderNumber}
        `;

        await dispatchOrderToDropea(orderNumber);

        const [order] = await sql`SELECT * FROM orders WHERE order_number = ${orderNumber}`;
        if (order) {
          let referralCredit = null;
          try {
            if (order.coupon_applied) {
              await incrementCouponUse(order.coupon_applied);
            }
            await upsertCustomer({
              email: order.customer_email,
              name: order.customer_name,
              phone: order.customer_phone,
              city: order.customer_city,
              orderAmount: order.total_amount
            });
            referralCredit = await creditReferralIfAny({
              referralCodeUsed: order.referral_code_used,
              buyerEmail: order.customer_email,
              orderNumber
            });
          } catch (custErr) {
            console.error('Customer/referral tracking error (non-fatal):', custErr.message);
          }

          if (referralCredit && referralCredit.referrerEmail) {
            try {
              await sendReferralRewardEmail({
                to: referralCredit.referrerEmail,
                referrerName: referralCredit.referrerName,
                rewardCode: referralCredit.rewardCode,
                orderNumber
              });
            } catch (refEmailErr) {
              console.error('Referral reward email error (non-fatal):', refEmailErr.message);
            }
          }

          try {
            await sendOrderConfirmationEmails({ ...order, payment_method: 'CARD' });
          } catch (emailErr) {
            console.error('Order email error (non-fatal):', emailErr.message);
          }
        }
      }
    }

    return res.status(200).json({ success: true, received: true });
  } catch (error) {
    if (recordedId) {
      await sql`DELETE FROM webhook_events WHERE source = 'stripe' AND event_id = ${recordedId}`.catch(() => {});
    }
    return sendSafeError(res, error, 'stripe-webhook');
  }
};
