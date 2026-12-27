// Handler: Public customer-facing actions (coupons, pixel config, newsletter, referrals, order tracking)

const { sql } = require('../_db');
const { upsertCustomer } = require('../_customers');
const { sendSupportInquiryAlert, sendFirstAttemptAlert } = require('../_email');
const { applyCors, enforceRateLimit, ensureSecuritySchema, sendSafeError, getQueryParam } = require('../_security');
const { recordFunnelStep, recordCheckoutAttempt, isLikelyBotUserAgent, normalizeOrigin, shouldSendFailedAlert } = require('../_telemetry');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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
        const raw = (row && row.value && typeof row.value === 'object') ? row.value : {};
        // Never leak private server-side META_CAPI_TOKEN to public browsers
        return res.status(200).json({
          success: true,
          config: {
            META_PIXEL_ID: raw.META_PIXEL_ID || '1420543999945424',
            TIKTOK_PIXEL_ID: raw.TIKTOK_PIXEL_ID || '',
            GOOGLE_ADS_ID: raw.GOOGLE_ADS_ID || '',
            GA4_MEASUREMENT_ID: raw.GA4_MEASUREMENT_ID || '',
            META_CAPI_CONFIGURED: !!(process.env.META_CAPI_TOKEN || raw.META_CAPI_TOKEN)
          }
        });
      }

      if (action === 'raffle_stats') {
        await ensureSecuritySchema();
        const category = String(getQueryParam(req, 'category') || 'belleza').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'belleza';
        const [cnt] = await sql`SELECT COUNT(*)::int AS total FROM raffle_entries WHERE category = ${category}`;
        return res.status(200).json({ success: true, category, total_entries: (cnt && cnt.total) || 0 });
      }

      if (action === 'get_card_status') {
        const [row] = await sql`SELECT value FROM site_settings WHERE key = 'cod_landings_card_config'`;
        const cfg = (row && row.value && typeof row.value === 'object') ? row.value : {};
        // Active by default; only disabled if admin explicitly paused card checkout.
        const enabled = cfg.enabled !== false;
        return res.status(200).json({
          success: true,
          enabled,
          paused_reason: enabled ? null : (cfg.wallet_paused_reason || 'ADMIN_PAUSED')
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

      if (action === 'enter_raffle') {
        if (body.website) {
          return res.status(200).json({ success: true, alreadyRegistered: false, total_entries: 1, category: 'belleza' });
        }
        await enforceRateLimit(req, res, 'enter_raffle', 10, 600);
        await ensureSecuritySchema();

        const name = String(body.name || '').trim().slice(0, 120);
        const email = String(body.email || '').toLowerCase().trim().slice(0, 160);
        const phone = String(body.phone || '').trim().slice(0, 40);
        const category = String(body.category || 'belleza').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32) || 'belleza';
        const sourcePath = String(body.source_path || '/belleza').trim().slice(0, 120);

        if (name.length < 2) {
          return res.status(400).json({ success: false, error: 'Introduce tu nombre para participar en el sorteo.' });
        }
        if (!EMAIL_RE.test(email)) {
          return res.status(400).json({ success: false, error: 'Introduce un correo electrónico válido.' });
        }

        const [inserted] = await sql`
          INSERT INTO raffle_entries (category, name, email, phone, source_path)
          VALUES (${category}, ${name}, ${email}, ${phone || null}, ${sourcePath})
          ON CONFLICT (category, email) DO NOTHING
          RETURNING id
        `;
        const [cnt] = await sql`SELECT COUNT(*)::int AS total FROM raffle_entries WHERE category = ${category}`;
        const alreadyRegistered = !inserted;
        return res.status(200).json({
          success: true,
          alreadyRegistered,
          category,
          total_entries: (cnt && cnt.total) || 1,
          message: alreadyRegistered
            ? 'Ya estabas inscrita en esta bolsa de sorteos con ese correo.'
            : '¡Participación registrada en la bolsa de sorteos!'
        });
      }

      if (action === 'submit_support_inquiry') {
        if (body.website) {
          return res.status(200).json({ success: true, inquiry_id: 0 });
        }
        await enforceRateLimit(req, res, 'support_inquiry', 6, 600);
        await ensureSecuritySchema();

        const customerName = String(body.name || '').trim().slice(0, 120);
        const customerEmail = String(body.email || '').toLowerCase().trim().slice(0, 160);
        const message = String(body.message || '').trim().slice(0, 1500);
        const productSlug = String(body.product || 'general').trim().slice(0, 80);
        const pagePath = String(body.page_path || '/tienda').trim().slice(0, 120);

        if (customerName.length < 2) {
          return res.status(400).json({ success: false, error: 'Introduce tu nombre.' });
        }
        if (!EMAIL_RE.test(customerEmail)) {
          return res.status(400).json({ success: false, error: 'Introduce un correo electrónico válido para poder responderte.' });
        }
        if (message.length < 8) {
          return res.status(400).json({ success: false, error: 'Cuéntanos brevemente tu duda (mínimo 8 caracteres).' });
        }

        const [saved] = await sql`
          INSERT INTO support_inquiries (product_slug, page_path, customer_name, customer_email, message, status)
          VALUES (${productSlug}, ${pagePath}, ${customerName}, ${customerEmail}, ${message}, 'OPEN')
          RETURNING id, created_at
        `;

        try {
          await sendSupportInquiryAlert({
            id: saved && saved.id,
            customerName,
            customerEmail,
            productSlug,
            pagePath,
            message
          });
        } catch (emailErr) {
          console.error('Support inquiry email alert error (non-fatal):', emailErr.message);
        }

        return res.status(200).json({
          success: true,
          inquiry_id: saved && saved.id,
          message: 'Consulta recibida. Te responderemos lo antes posible en tu correo electrónico.'
        });
      }

      if (action === 'track_funnel') {
        if (body.website) return res.status(200).json({ success: true });
        await enforceRateLimit(req, res, 'track_funnel', 60, 300);
        const step = String(body.step || '').trim().toLowerCase();
        const landingPath = String(body.landing_path || '').trim();
        const utm = body.utm && typeof body.utm === 'object' ? body.utm : null;
        const referer = String(body.referer || (req.headers && req.headers.referer) || '').slice(0, 300);
        const userAgent = String((req.headers && req.headers['user-agent']) || '');

        if (['visit', 'view_content', 'form_start', 'checkout_err'].includes(step)) {
          await recordFunnelStep({ landingPath, utm, referer, userAgent, step });
        }
        if (step === 'form_start' || step === 'checkout_err') {
          const eventType = step === 'form_start' ? 'FORM_START' : (body.error_code || 'CLIENT_ERROR');
          await recordCheckoutAttempt({
            landingPath,
            eventType,
            paymentMethod: body.payment_method || null,
            errorCode: body.error_code || null,
            errorMessage: body.error_message || null,
            orderNumber: body.order_number || null,
            utm,
            referer,
            userAgent
          });
          if (!isLikelyBotUserAgent(userAgent)) {
            const canAlert = await shouldSendFailedAlert('real_attempt_' + step + '_' + landingPath, 1800);
            if (canAlert) {
              try {
                await sendFirstAttemptAlert({
                  landingPath: landingPath || '/tienda',
                  eventType,
                  origin: normalizeOrigin(utm, referer),
                  utm,
                  errorCode: body.error_code || null,
                  errorMessage: body.error_message || null
                });
              } catch (_) {}
            }
          }
        }
        return res.status(200).json({ success: true });
      }

      if (action === 'track_order') {
        const orderNumber = String(body.order_number || '').trim().toUpperCase();
        const email = String(body.email || '').toLowerCase().trim();
        if (!orderNumber) return res.status(400).json({ success: false, error: 'order_number es requerido' });

        await ensureSecuritySchema();
        const [order] = await sql`
          SELECT order_number, customer_email, customer_city, pack_selected, total_amount,
                 shipping_status, payment_status, payment_method, tracking_code, tracking_url,
                 created_at, cross_sell_data, cart_items
          FROM orders WHERE UPPER(order_number) = ${orderNumber}
        `;
        const storedEmail = String((order && order.customer_email) || '').toLowerCase().trim();
        if (!order || (email && storedEmail !== email)) {
          return res.status(200).json({ success: false, error: 'No encontramos ningún pedido con esos datos.' });
        }

        const resolvedTrackingUrl = order.tracking_url ||
          (order.tracking_code ? `https://www.gls-spain.es/es/seguimiento/?match=${encodeURIComponent(order.tracking_code)}` : null);
        // Never expose internal wallet status to customer; map to neutral confirmation-in-progress status
        const publicShippingStatus = order.shipping_status === 'WALLET_INSUFFICIENT'
          ? 'PROCESSING'
          : order.shipping_status;

        const mainSlug = (order.cross_sell_data && order.cross_sell_data.mainSlug)
          || (Array.isArray(order.cart_items) && order.cart_items[0] && order.cart_items[0].id)
          || null;

        return res.status(200).json({
          success: true,
          order_number: order.order_number,
          pack_selected: order.pack_selected || null,
          total_amount: order.total_amount != null ? parseFloat(order.total_amount) : null,
          customer_city: order.customer_city || null,
          shipping_status: publicShippingStatus,
          payment_status: order.payment_status,
          payment_method: order.payment_method,
          tracking_code: order.tracking_code,
          tracking_url: resolvedTrackingUrl,
          created_at: order.created_at,
          main_slug: mainSlug,
          cross_sell_data: order.cross_sell_data || null
        });
      }

      return res.status(400).json({ success: false, error: 'Unknown action' });
    }

    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  } catch (error) {
    return sendSafeError(res, error, 'customer-actions');
  }
};
