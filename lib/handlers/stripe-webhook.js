// Handler: Stripe payment confirmation webhook (raw Buffer signature + event.id idempotency)

const Stripe = require('stripe');
const { sql } = require('../_db');
const { dispatchOrderToDropea } = require('../_dropea');
const { upsertCustomer, creditReferralIfAny, incrementCouponUse } = require('../_customers');
const { sendOrderConfirmationEmails, sendWalletInsufficientAlert, sendReferralRewardEmail, sendFailedCheckoutAlert } = require('../_email');
const { ensureSecuritySchema, readRawBodyBuffer, sendSafeError } = require('../_security');
const { sendMetaConversionEvent } = require('../_meta-capi');
const { sendWhatsAppOrderAlert } = require('../_whatsapp');
const { recordFunnelStep, recordCheckoutAttempt, shouldSendFailedAlert } = require('../_telemetry');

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

        // If customer omitted optional email on a COD landing, capture the real email collected by Stripe Checkout.
        const stripeEmail = String(
          (session.customer_details && session.customer_details.email) || session.customer_email || ''
        ).toLowerCase().trim();
        const hadSyntheticEmail = /^cod-\d+@kivaneli\.es$/i.test(String(updatedOrder.customer_email || ''));
        if (stripeEmail && stripeEmail.includes('@') && hadSyntheticEmail) {
          await sql`
            UPDATE orders SET customer_email = ${stripeEmail}, updated_at = now()
            WHERE order_number = ${orderNumber}
          `;
          await sql`
            UPDATE customer_digital_access SET customer_email = ${stripeEmail}
            WHERE order_id = ${orderNumber}
          `;
        }

        await sql`
          UPDATE customer_digital_access
          SET is_unlocked = true,
              unlocked_at = now(),
              payment_status = 'COMPLETED',
              guides_unlocked = '["1_Guia_Diario_Ritual_30_Dias_KIVANELI.pdf","2_Guia_Secretos_Fitocosmetica_KIVANELI.pdf","3_Guia_Protocolo_Mirada_Radiante_KIVANELI.pdf"]'::jsonb
          WHERE order_id = ${orderNumber}
        `;

        const dispatch = await dispatchOrderToDropea(orderNumber);

        const [order] = await sql`SELECT * FROM orders WHERE order_number = ${orderNumber}`;
        if (order) {
          // If cross-sell bump uses a different supplier (Beauty), dispatch linked 2nd Dropea order automatically
          if (order.cross_sell_data && order.cross_sell_data.hasBump && !order.cross_sell_data.sameSupplier && Array.isArray(order.cart_items) && order.cart_items.length === 2) {
            try {
              const { resolveDropeaLineItems, sendAndResolveDropeaOrder, confirmDropeaOrder } = require('../_dropea');
              const bumpItem = order.cart_items[1];
              const bumpOrderNum = `${orderNumber}-BUMP`;
              const bumpOrderObj = { ...order, order_number: bumpOrderNum, total_amount: bumpItem.price };
              const bumpLines = await resolveDropeaLineItems([bumpItem], bumpOrderObj);
              const bumpCreated = await sendAndResolveDropeaOrder(bumpOrderObj, bumpLines);
              if (bumpCreated && bumpCreated.dropeaOrderId != null) {
                await confirmDropeaOrder(bumpCreated.dropeaOrderId, bumpOrderNum).catch(() => {});
                const nextCs = { ...order.cross_sell_data, linked_order_number: bumpOrderNum, linked_dropea_order_id: String(bumpCreated.dropeaOrderId) };
                await sql`UPDATE orders SET cross_sell_data = ${JSON.stringify(nextCs)}::jsonb WHERE order_number = ${orderNumber}`;
              }
            } catch (bumpErr) {
              console.error('Linked card bump dispatch error (non-fatal):', bumpErr.message);
            }
          }
          // Server-side Meta Conversions API: Purchase ONLY when Stripe confirms card payment AND visitor consented
          if (session.metadata && session.metadata.marketing_consent === '1') {
            sendMetaConversionEvent({
              eventName: 'Purchase',
              order,
              contentIds: order.pack_selected ? [order.pack_selected] : []
            }).catch(() => {});
          }

          // Instant WhatsApp alert to Alex & Elisabet (non-blocking)
          sendWhatsAppOrderAlert({ eventType: 'NEW_ORDER', order }).catch(() => {});
          const cardMainSlug = (order.cross_sell_data && order.cross_sell_data.mainSlug)
            || (Array.isArray(order.cart_items) && order.cart_items[0] && order.cart_items[0].id)
            || '';
          const cardLandingPath = cardMainSlug ? '/' + String(cardMainSlug).split('-')[0] : '/tienda';
          recordFunnelStep({ landingPath: cardLandingPath, utm: order.utm || null, step: 'purchase_card', skipBotCheck: true }).catch(() => {});
          // If Dropea returned INSUFFICIENT_BALANCE on confirm, keep the order safely created
          // in Dropea (PENDING) & Neon (WALLET_INSUFFICIENT), keep card checkout active as
          // requested by Alex, and send an immediate urgent email so he tops up & confirms in 1 click.
          if (dispatch && dispatch.insufficientBalance) {
            try {
              const [existingCfg] = await sql`SELECT value FROM site_settings WHERE key = 'cod_landings_card_config'`;
              const prev = (existingCfg && existingCfg.value && typeof existingCfg.value === 'object') ? existingCfg.value : {};
              const alertCfg = {
                ...prev,
                enabled: prev.enabled !== false,
                wallet_last_shortfall: dispatch.walletFailureMessage || 'Saldo insuficiente en monedero Dropea',
                wallet_paused_order: orderNumber,
                shortfall_at: new Date().toISOString()
              };
              await sql`
                INSERT INTO site_settings (key, value, updated_at)
                VALUES ('cod_landings_card_config', ${JSON.stringify(alertCfg)}::jsonb, now())
                ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
              `;
            } catch (cfgErr) {
              console.error('Wallet shortfall metadata error (non-fatal):', cfgErr.message);
            }
            try {
              await sendWalletInsufficientAlert({
                order,
                dropeaOrderId: dispatch.dropeaOrderId,
                failureMessage: dispatch.walletFailureMessage,
                requestedAmount: dispatch.walletRequested,
                availableAmount: dispatch.walletAvailable,
                shortfallAmount: dispatch.walletShortfall
              });
            } catch (alertErr) {
              console.error('Wallet alert email error (non-fatal):', alertErr.message);
            }
          }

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

    if (event.type === 'payment_intent.payment_failed' || event.type === 'checkout.session.expired') {
      const obj = (event.data && event.data.object) || {};
      const orderNumber = (obj.metadata && obj.metadata.order_number) || '';
      const isExpired = event.type === 'checkout.session.expired';
      const evType = isExpired ? 'STRIPE_EXPIRED' : 'STRIPE_FAILED';
      const reason = isExpired
        ? 'Sesión de pago con tarjeta expirada sin completar'
        : ((obj.last_payment_error && obj.last_payment_error.message) || 'Tarjeta rechazada o error de autenticación 3DS');

      let order = null;
      if (orderNumber) {
        const nextPayStatus = isExpired ? 'EXPIRED' : 'PAYMENT_FAILED';
        const rows = await sql`
          UPDATE orders
          SET payment_status = ${nextPayStatus}, updated_at = now()
          WHERE order_number = ${orderNumber} AND payment_status = 'PENDING_STRIPE'
          RETURNING *
        `;
        order = rows && rows[0];
        if (!order) {
          const [existing] = await sql`SELECT * FROM orders WHERE order_number = ${orderNumber}`;
          order = existing || null;
        }
      }

      const mainSlug = order && ((order.cross_sell_data && order.cross_sell_data.mainSlug) || (Array.isArray(order.cart_items) && order.cart_items[0] && order.cart_items[0].id)) || '';
      const failLanding = mainSlug ? '/' + String(mainSlug).split('-')[0] : '/tienda';
      await Promise.all([
        recordFunnelStep({ landingPath: failLanding, utm: (order && order.utm) || null, step: 'checkout_err', skipBotCheck: true }),
        recordCheckoutAttempt({
          landingPath: failLanding,
          eventType: evType,
          paymentMethod: 'CARD',
          errorCode: (obj.last_payment_error && obj.last_payment_error.code) || (isExpired ? 'SESSION_EXPIRED' : 'PAYMENT_FAILED'),
          errorMessage: reason,
          orderNumber: orderNumber || null,
          utm: (order && order.utm) || null,
          skipBotCheck: true
        })
      ]);

      const dedupeId = orderNumber || obj.id || 'stripe';
      shouldSendFailedAlert(`stripe:${dedupeId}`).then((ok) => {
        if (!ok) return;
        sendFailedCheckoutAlert({
          eventType: evType,
          orderNumber: orderNumber || String(obj.id || ''),
          product: (order && order.pack_selected) || 'Checkout Stripe',
          amount: order ? order.total_amount : (obj.amount_total != null ? obj.amount_total / 100 : (obj.amount != null ? obj.amount / 100 : null)),
          paymentMethod: 'Tarjeta (Stripe)',
          reason,
          utm: (order && order.utm) || null
        }).catch(() => {});
        if (order) {
          sendWhatsAppOrderAlert({ eventType: 'PAYMENT_FAILED', order, rawStatus: reason }).catch(() => {});
        }
      }).catch(() => {});
    }

    return res.status(200).json({ success: true, received: true });
  } catch (error) {
    if (recordedId) {
      await sql`DELETE FROM webhook_events WHERE source = 'stripe' AND event_id = ${recordedId}`.catch(() => {});
    }
    return sendSafeError(res, error, 'stripe-webhook');
  }
};
