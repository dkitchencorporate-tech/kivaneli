// Handler: Public product catalog

const { sql } = require('../_db');
const { applyCors, sendSafeError } = require('../_security');

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'GET, OPTIONS', allowPublicOrigins: true });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method Not Allowed' });

  try {
    const products = await sql`
      SELECT id, slug, name, short_name, description_html, category, section, badge,
             price, regular_price, impulse_price, image_url, extra_images, video_url,
             dropea_variant_id, dropea_sku, bundle_items, in_stock,
             show_in_home, show_in_upsell, show_in_recommended
      FROM products
      WHERE is_active = true
      ORDER BY sort_order ASC, created_at ASC
    `;

    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    return res.status(200).json({ success: true, products });
  } catch (error) {
    return sendSafeError(res, error, 'products');
  }
};
