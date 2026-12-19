// Handler: Public customer-facing actions (coupons, pixel config, newsletter, referrals, order tracking)

const { sql } = require('../_db');
const { upsertCustomer } = require('../_customers');
const { applyCors, enforceRateLimit, ensureSecuritySchema, sendSafeError, getQueryParam } = require('../_security');

const SITE_URL = process.env.SITE_URL || 'https://kivaneli.es';

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'GET, POST, OPTIONS', allowPublicOrigins: true });

  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    if (req.method === 'GET') {
      const action = getQueryParam(req, 'action');

      if (action === 'validate_coupon') {
        await enforceRateLimit(req, res, 'validate_coupon', 30, 300);
        const code = String(getQueryParam(req, 'code') || '').trim().toUpperCase();
        if (!code) return res.status(200).json({ success: false, error: 'Código requerido' });

        const [coupon] = await sql`
          SELECT code, discount_type, discount_value, min_order_amount, is_active, max_uses, uses_count, expires_at
          FROM discount_coupons WHERE code = ${code}
        `;

        if (!coupon || !coupon.is_active) return res.status(200).json({ success: false, error: 'Código no válido' });
        if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) return res.status(200).json({ success: false, error: 'Cupón caducado' });
        if (coupon.uses_count >= coupon.max_uses) return res.status(200).json({ success: false, error: 'Cupón agotado' });

        return res.status(200).json({
          success: true,
          code: coupon.code,
          discount_type: coupon.discount_type,
          discount_value: parseFloat(coupon.discount_value),
          min_order_amount: parseFloat(coupon.min_order_amount || 0)
        });
      }

      if (action === 'get_pixel_config') {
        const [row] = await sql`SELECT value FROM site_settings WHERE key = 'pixel_config'`;
        return res.status(200).json({ success: true, config: (row && row.value) || {} });
      }

      if (action === 'get_card_status') {
        const [row] = await sql`SELECT value FROM site_settings WHERE key = 'cod_landings_card_config'`;
        const cfg = (row && row.value && typeof row.value === 'object') ? row.value : {};
        // Default OFF until admin explicitly activates after topping up the Dropea wallet.
        const enabled = cfg.enabled === true && !cfg.wallet_paused_reason;
        return res.status(200).json({
          success: true,
          enabled,
          paused_reason: cfg.wallet_paused_reason || (cfg.enabled === true ? null : 'AWAITING_WALLET_TOPUP')
        });
      }

      if (action === 'referral_info') {
        const email = String(getQueryParam(req, 'email') || '').toLowerCase().trim();
        if (!email) return res.status(400).json({ success: false, error: 'email es requerido' });

        const [customer] = await sql`SELECT name, referral_code FROM customers WHERE email = ${email}`;
        if (!customer) return res.status(200).json({ success: false, error: 'Clienta no encontrada' });

        return res.status(200).json({
          success: true,
          referral_code: customer.referral_code,
          referral_link: `${SITE_URL}/?ref=${customer.referral_code}`
        });
      }

      return res.status(400).json({ success: false, error: 'Unknown action' });
    }

    if (req.method === 'POST') {
      await enforceRateLimit(req, res, 'customer_post', 15, 600);
      const { action, ...body } = req.body || {};

      if (action === 'newsletter_signup') {
        const email = String(body.email || '').toLowerCase().trim();
        if (!email) return res.status(400).json({ success: false, error: 'email es requerido' });

        const referralCode = await upsertCustomer({ email, name: body.name, orderAmount: 0 });
        return res.status(200).json({
          success: true,
          coupon: 'SEDA10',
          referral_code: referralCode,
          referral_link: `${SITE_URL}/?ref=${referralCode}`
        });
      }

      if (action === 'generate_referral') {
        const email = String(body.email || '').toLowerCase().trim();
        if (!email || !body.name) return res.status(400).json({ success: false, error: 'name y email son requeridos' });

        const referralCode = await upsertCustomer({ email, name: body.name, phone: body.phone, orderAmount: 0 });
        await sql`
          INSERT INTO referral_optins (email, name, referral_code, source)
          VALUES (${email}, ${body.name}, ${referralCode}, 'club_amigas_form')
        `;
        return res.status(200).json({
          success: true,
          referral_code: referralCode,
          referral_link: `${SITE_URL}/?ref=${referralCode}`
        });
      }

      if (action === 'confirm_referral_optin') {
        const email = String(body.email || '').toLowerCase().trim();
        if (!email) return res.status(400).json({ success: false, error: 'email es requerido' });

        const referralCode = await upsertCustomer({ email, name: body.name, orderAmount: 0 });
        await sql`
          INSERT INTO referral_optins (email, name, referral_code, source, order_number)
          VALUES (${email}, ${body.name || null}, ${referralCode}, 'post_purchase', ${body.order_number || null})
        `;
        return res.status(200).json({
          success: true,
          referral_code: referralCode,
          referral_link: `${SITE_URL}/?ref=${referralCode}`
        });
      }

      if (action === 'track_order') {
        const orderNumber = String(body.order_number || '').trim();
        const email = String(body.email || '').toLowerCase().trim();
        if (!orderNumber) return res.status(400).json({ success: false, error: 'order_number es requerido' });

        await ensureSecuritySchema();
        const [order] = await sql`
          SELECT order_number, customer_email, shipping_status, payment_status, payment_method, tracking_code, tracking_url, created_at
          FROM orders WHERE order_number = ${orderNumber}
        `;
        if (!order || (email && order.customer_email !== email)) {
          return res.status(200).json({ success: false, error: 'No encontramos ningún pedido con esos datos.' });
        }

        const resolvedTrackingUrl = order.tracking_url ||
          (order.tracking_code ? `https://www.gls-spain.es/es/seguimiento/?match=${encodeURIComponent(order.tracking_code)}` : null);

        return res.status(200).json({
          success: true,
          order_number: order.order_number,
          shipping_status: order.shipping_status,
          payment_status: order.payment_status,
          payment_method: order.payment_method,
          tracking_code: order.tracking_code,
          tracking_url: resolvedTrackingUrl,
          created_at: order.created_at
        });
      }

      return res.status(400).json({ success: false, error: 'Unknown action' });
    }

    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  } catch (error) {
    return sendSafeError(res, error, 'customer-actions');
  }
};
