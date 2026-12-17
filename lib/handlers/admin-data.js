// Handler: Aggregated admin dashboard data (Neon-backed)

const { sql } = require('../_db');
const { requireAdmin } = require('../_auth');
const { applyCors, sendSafeError } = require('../_security');

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'GET, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method Not Allowed' });

  try {
    await requireAdmin(req);

    const [orders, templates, coupons, customers, referrals, referralOptins, logs, products] = await Promise.all([
      sql`SELECT * FROM orders ORDER BY created_at DESC`,
      sql`SELECT * FROM email_templates ORDER BY created_at ASC`,
      sql`SELECT * FROM discount_coupons ORDER BY created_at DESC`,
      sql`SELECT * FROM customers`,
      sql`SELECT * FROM referrals`,
      sql`SELECT * FROM referral_optins ORDER BY created_at DESC`,
      sql`SELECT * FROM email_campaign_logs ORDER BY sent_at DESC LIMIT 20`,
      sql`SELECT * FROM products ORDER BY sort_order ASC, created_at ASC`
    ]);

    return res.status(200).json({
      success: true,
      orders,
      templates,
      coupons,
      customers,
      referrals,
      referralOptins,
      logs,
      products
    });
  } catch (error) {
    return sendSafeError(res, error, 'admin-data');
  }
};
