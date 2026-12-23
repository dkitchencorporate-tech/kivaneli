// Handler: Aggregated admin dashboard data (Neon-backed)

const { sql } = require('../_db');
const { requireAdmin } = require('../_auth');
const { applyCors, ensureSecuritySchema, sendSafeError } = require('../_security');
const { checkStaleCodOrders, checkPostDeliveryFollowups } = require('../_stale-cod');

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'GET, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method Not Allowed' });

  try {
    await requireAdmin(req);
    await ensureSecuritySchema();

    // Non-blocking daytime check for COD orders stuck >2h + 24h/72h post-delivery followups
    checkStaleCodOrders().catch(() => {});
    checkPostDeliveryFollowups().catch(() => {});

    const [orders, templates, coupons, customers, referrals, referralOptins, logs, products, cardCfgRows, walletRows, supportInquiries, waCfgRows, funnelDaily, checkoutAttempts] = await Promise.all([
      sql`SELECT * FROM orders ORDER BY created_at DESC`,
      sql`SELECT * FROM email_templates ORDER BY created_at ASC`,
      sql`SELECT * FROM discount_coupons ORDER BY created_at DESC`,
      sql`SELECT * FROM customers`,
      sql`SELECT * FROM referrals`,
      sql`SELECT * FROM referral_optins ORDER BY created_at DESC`,
      sql`SELECT * FROM email_campaign_logs ORDER BY sent_at DESC LIMIT 20`,
      sql`SELECT * FROM products ORDER BY sort_order ASC, created_at ASC`,
      sql`SELECT value FROM site_settings WHERE key = 'cod_landings_card_config'`,
      sql`SELECT value FROM site_settings WHERE key = 'dropea_wallet_tracker'`,
      sql`SELECT * FROM support_inquiries ORDER BY (CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END), created_at DESC LIMIT 100`,
      sql`SELECT value FROM site_settings WHERE key = 'whatsapp_alerts_config'`,
      sql`SELECT day, landing_path, origin_source, visits, view_content, form_starts, leads_cod, purchases_card, checkout_errors FROM landing_funnel_daily WHERE day >= ((now() AT TIME ZONE 'Europe/Madrid')::date - interval '14 days') ORDER BY day DESC, visits DESC`,
      sql`SELECT id, landing_path, origin_source, event_type, payment_method, error_code, error_message, order_number, utm, created_at FROM checkout_attempts ORDER BY created_at DESC LIMIT 80`
    ]);

    const rawCardCfg = (cardCfgRows && cardCfgRows[0] && cardCfgRows[0].value) || {};
    const cardEnabled = rawCardCfg.enabled !== false;
    const cardLandingsConfig = {
      enabled: cardEnabled,
      wallet_paused_reason: cardEnabled ? null : (rawCardCfg.wallet_paused_reason || 'ADMIN_PAUSED'),
      wallet_last_shortfall: rawCardCfg.wallet_last_shortfall || null,
      wallet_paused_order: rawCardCfg.wallet_paused_order || null,
      paused_at: rawCardCfg.paused_at || null
    };

    const rawWallet = (walletRows && walletRows[0] && walletRows[0].value) || {};
    const walletTracker = {
      estimated_balance: Number(rawWallet.estimated_balance || 0),
      total_withdrawn: Number(rawWallet.total_withdrawn || 0),
      last_topup_eur: Number(rawWallet.last_topup_eur || 0),
      source: rawWallet.source || 'manual',
      updated_at: rawWallet.updated_at || null
    };

    const rawWaCfg = (waCfgRows && waCfgRows[0] && waCfgRows[0].value && typeof waCfgRows[0].value === 'object') ? waCfgRows[0].value : {};
    const hasWaToken = !!(process.env.WHATSAPP_CLOUD_TOKEN || rawWaCfg.WHATSAPP_CLOUD_TOKEN);
    const waPhoneId = String(process.env.WHATSAPP_PHONE_NUMBER_ID || rawWaCfg.WHATSAPP_PHONE_NUMBER_ID || '').trim();
    const whatsappAlertsConfig = {
      phone_number_id: waPhoneId,
      alert_phones: String(process.env.WHATSAPP_ALERT_PHONES || rawWaCfg.WHATSAPP_ALERT_PHONES || '34623550119'),
      template_name: String(process.env.WHATSAPP_TEMPLATE_NAME || rawWaCfg.WHATSAPP_TEMPLATE_NAME || ''),
      token_configured: hasWaToken,
      env_managed: !!(process.env.WHATSAPP_CLOUD_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID)
    };

    const integrationsHealth = {
      smtp_configured: !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS),
      smtp_host: process.env.SMTP_HOST || 'smtp.serviciodecorreo.es',
      smtp_user: process.env.SMTP_USER || process.env.ADMIN_EMAIL || '',
      dropea_configured: !!process.env.DROPEA_API_TOKEN,
      stripe_configured: !!process.env.STRIPE_SECRET_KEY,
      stripe_webhook_configured: !!process.env.STRIPE_WEBHOOK_SECRET,
      whatsapp_configured: !!(hasWaToken && waPhoneId)
    };

    return res.status(200).json({
      success: true,
      orders,
      templates,
      coupons,
      customers,
      referrals,
      referralOptins,
      logs,
      products,
      cardLandingsConfig,
      walletTracker,
      supportInquiries,
      whatsappAlertsConfig,
      funnelDaily,
      checkoutAttempts,
      integrationsHealth
    });
  } catch (error) {
    return sendSafeError(res, error, 'admin-data');
  }
};
