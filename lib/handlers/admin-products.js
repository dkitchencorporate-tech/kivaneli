// Handler: Admin product management (full CRUD)

const { sql } = require('../_db');
const { requireAdmin } = require('../_auth');
const { applyCors, logAdminAction, sendSafeError } = require('../_security');

function slugify(text) {
  return String(text)
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'GET, POST, PATCH, DELETE, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const admin = await requireAdmin(req);

    if (req.method === 'GET') {
      const products = await sql`SELECT * FROM products ORDER BY sort_order ASC, created_at ASC`;
      return res.status(200).json({ success: true, products });
    }

    if (req.method === 'POST') {
      const b = req.body || {};
      if (!b.name || b.price == null) {
        return res.status(400).json({ success: false, error: 'name y price son requeridos' });
      }

      let slug = b.slug ? slugify(b.slug) : slugify(b.name);
      const existing = await sql`SELECT 1 FROM products WHERE slug = ${slug}`;
      if (existing.length > 0) slug = `${slug}-${Date.now().toString().slice(-5)}`;

      const needsReview = !!b.needs_review;
      const isActive = needsReview ? false : b.is_active !== false;

      const [product] = await sql`
        INSERT INTO products (
          dropea_product_id, dropea_variant_id, dropea_sku, slug, name, short_name,
          description_html, category, section, badge, price, regular_price, impulse_price,
          image_url, extra_images, video_url, bundle_items, is_active, in_stock, needs_review, sort_order,
          show_in_home, show_in_upsell, show_in_recommended
        ) VALUES (
          ${b.dropea_product_id || null}, ${b.dropea_variant_id || null}, ${b.dropea_sku || null},
          ${slug}, ${b.name}, ${b.short_name || b.name}, ${b.description_html || ''},
          ${b.category || null}, ${b.section || 'CATALOG'}, ${b.badge || null},
          ${b.price}, ${b.regular_price || null}, ${b.impulse_price || null},
          ${b.image_url || null}, ${JSON.stringify(b.extra_images || [])}::jsonb, ${b.video_url || null},
          ${b.bundle_items ? JSON.stringify(b.bundle_items) : null}::jsonb,
          ${isActive}, ${b.in_stock !== false}, ${needsReview}, ${b.sort_order || 0},
          ${b.show_in_home !== false}, ${b.show_in_upsell !== false}, ${b.show_in_recommended !== false}
        )
        RETURNING *
      `;
      await logAdminAction(req, admin.sub, 'product_create', product.slug);
      return res.status(200).json({ success: true, product });
    }

    if (req.method === 'PATCH') {
      const { id, ...fields } = req.body || {};
      if (!id) return res.status(400).json({ success: false, error: 'id es requerido' });

      const [current] = await sql`SELECT * FROM products WHERE id = ${id}`;
      if (!current) return res.status(404).json({ success: false, error: 'Producto no encontrado' });

      const merged = { ...current, ...fields };
      const isActive = merged.needs_review ? false : merged.is_active;

      const [product] = await sql`
        UPDATE products SET
          name = ${merged.name},
          short_name = ${merged.short_name},
          description_html = ${merged.description_html},
          category = ${merged.category},
          section = ${merged.section},
          badge = ${merged.badge},
          price = ${merged.price},
          regular_price = ${merged.regular_price},
          impulse_price = ${merged.impulse_price},
          image_url = ${merged.image_url},
          extra_images = ${JSON.stringify(merged.extra_images || [])}::jsonb,
          video_url = ${merged.video_url || null},
          bundle_items = ${merged.bundle_items ? JSON.stringify(merged.bundle_items) : null}::jsonb,
          is_active = ${isActive},
          in_stock = ${merged.in_stock},
          needs_review = ${!!merged.needs_review},
          sort_order = ${merged.sort_order},
          show_in_home = ${merged.show_in_home !== false},
          show_in_upsell = ${merged.show_in_upsell !== false},
          show_in_recommended = ${merged.show_in_recommended !== false},
          dropea_product_id = ${merged.dropea_product_id},
          dropea_variant_id = ${merged.dropea_variant_id},
          dropea_sku = ${merged.dropea_sku},
          updated_at = now()
        WHERE id = ${id}
        RETURNING *
      `;
      await logAdminAction(req, admin.sub, 'product_update', product ? product.slug : String(id));
      return res.status(200).json({ success: true, product });
    }

    if (req.method === 'DELETE') {
      const { id } = req.body || {};
      if (!id) return res.status(400).json({ success: false, error: 'id es requerido' });
      await sql`DELETE FROM products WHERE id = ${id}`;
      await logAdminAction(req, admin.sub, 'product_delete', String(id));
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  } catch (error) {
    return sendSafeError(res, error, 'admin-products');
  }
};
