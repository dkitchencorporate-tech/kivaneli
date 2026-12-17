// Handler: Admin write actions + daily Dropea stock alert cron

const { sql } = require('../_db');
const { requireAdmin } = require('../_auth');
const { cancelDropeaOrder, getShopStockLevels } = require('../_dropea');
const { sendEmail } = require('../_email');
const { applyCors, logAdminAction, sendSafeError, timingSafeTextEqual, getQueryParam } = require('../_security');
const { put } = require('@vercel/blob');

const ADMIN_ALERT_EMAIL = process.env.ADMIN_ALERT_EMAIL || 'beauty@kivaneli.es';
const LOW_STOCK_THRESHOLD = 15;
const UPLOAD_MAX_BYTES = { image: 3 * 1024 * 1024, video: 3 * 1024 * 1024 };

async function runStockAlertCheck() {
  const [shopItems, products] = await Promise.all([
    getShopStockLevels(),
    sql`SELECT slug, name, dropea_product_id, in_stock, is_active FROM products WHERE is_active = true AND bundle_items IS NULL`
  ]);

  const stockByProductId = {};
  for (const item of shopItems) {
    const variant = item.variants && item.variants[0];
    if (variant) stockByProductId[item.id] = variant.stock;
  }

  const outOfStock = [];
  const lowStock = [];

  for (const p of products) {
    if (!p.dropea_product_id || !(p.dropea_product_id in stockByProductId)) continue;
    const stock = stockByProductId[p.dropea_product_id];

    if (stock <= 0 && p.in_stock) {
      await sql`UPDATE products SET in_stock = false, updated_at = now() WHERE slug = ${p.slug}`;
      outOfStock.push({ name: p.name, stock });
    } else if (stock > 0 && stock < LOW_STOCK_THRESHOLD) {
      lowStock.push({ name: p.name, stock });
    }
  }

  if (outOfStock.length || lowStock.length) {
    const rows = [
      ...outOfStock.map(p => `<li><strong>${p.name}</strong> — AGOTADO (marcado automáticamente como no disponible)</li>`),
      ...lowStock.map(p => `<li><strong>${p.name}</strong> — quedan ${p.stock} unidades</li>`)
    ].join('');
    try {
      await sendEmail({
        to: ADMIN_ALERT_EMAIL,
        subject: `⚠️ Alerta de stock KIVANELI (${outOfStock.length} agotados, ${lowStock.length} bajos)`,
        html: `<div style="font-family:Arial,sans-serif;"><h3>Revisión diaria de stock Dropea</h3><ul>${rows}</ul></div>`
      });
    } catch (e) {
      console.error('Stock alert email error (non-fatal):', e.message);
    }
  }

  return { checked: products.length, outOfStock, lowStock };
}

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'GET, POST, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();

  const queryAction = getQueryParam(req, 'action');
  if (req.method === 'GET' && queryAction === 'check_stock_alerts') {
    const rawAuth = req.headers['authorization'] || req.headers['Authorization'] || '';
    const auth = Array.isArray(rawAuth) ? rawAuth[0] : String(rawAuth);
    const expected = process.env.CRON_SECRET ? `Bearer ${process.env.CRON_SECRET}` : '';
    if (!expected || !timingSafeTextEqual(auth, expected)) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    try {
      const result = await runStockAlertCheck();
      return res.status(200).json({ success: true, ...result });
    } catch (e) {
      return sendSafeError(res, e, 'admin-actions:cron');
    }
  }

  try {
    const admin = await requireAdmin(req);

    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, error: 'Method Not Allowed' });
    }

    const { action, ...body } = req.body || {};

    if (action === 'create_coupon') {
      const { code, discount_type, discount_value, min_order_amount, landing_id, description } = body;
      if (!code || !discount_type || discount_value == null) {
        return res.status(400).json({ success: false, error: 'code, discount_type y discount_value son requeridos' });
      }
      if (!description || !String(description).trim()) {
        return res.status(400).json({ success: false, error: 'La descripción (para qué es este cupón) es obligatoria' });
      }

      const upperCode = String(code).trim().toUpperCase();
      const [coupon] = await sql`
        INSERT INTO discount_coupons (code, discount_type, discount_value, min_order_amount, landing_id, description, is_active)
        VALUES (${upperCode}, ${discount_type}, ${discount_value}, ${min_order_amount || 0}, ${landing_id || null}, ${String(description).trim()}, true)
        ON CONFLICT (code) DO UPDATE SET
          discount_type = excluded.discount_type,
          discount_value = excluded.discount_value,
          min_order_amount = excluded.min_order_amount,
          landing_id = excluded.landing_id,
          description = excluded.description,
          is_active = true
        RETURNING *
      `;
      await logAdminAction(req, admin.sub, 'create_coupon', upperCode);
      return res.status(200).json({ success: true, coupon });
    }

    if (action === 'toggle_coupon') {
      const { id, is_active } = body;
      if (!id || typeof is_active !== 'boolean') {
        return res.status(400).json({ success: false, error: 'id e is_active son requeridos' });
      }

      const [coupon] = await sql`
        UPDATE discount_coupons SET is_active = ${is_active} WHERE id = ${id} RETURNING *
      `;
      await logAdminAction(req, admin.sub, 'toggle_coupon', String(id), { is_active });
      return res.status(200).json({ success: true, coupon });
    }

    if (action === 'broadcast') {
      const { template_slug, coupon_included, recipients } = body;
      if (!template_slug) {
        return res.status(400).json({ success: false, error: 'template_slug es requerido' });
      }

      const list = Array.isArray(recipients) ? recipients.filter(r => r && r.email) : [];
      if (!list.length) {
        return res.status(400).json({ success: false, error: 'No hay destinatarias reales todavía (la base de clientas está vacía).' });
      }

      const [template] = await sql`SELECT subject, html_body FROM email_templates WHERE slug = ${template_slug} AND is_active = true`;
      if (!template) {
        return res.status(400).json({ success: false, error: `Plantilla "${template_slug}" no encontrada o inactiva` });
      }

      let sent = 0;
      let failed = 0;

      for (const r of list) {
        const html = template.html_body
          .replace(/\{\{customer_name\}\}/g, r.name || 'clienta')
          .replace(/\{\{referrer_name\}\}/g, r.name || 'clienta')
          .replace(/\{\{recovery_discount_code\}\}/g, coupon_included || '')
          .replace(/\{\{voucher_code\}\}/g, coupon_included || '')
          .replace(/\{\{vip_code\}\}/g, coupon_included || '')
          .replace(/\{\{referral_code\}\}/g, coupon_included || '')
          .replace(/\{\{[a-z_]+\}\}/gi, '');
        const subject = (template.subject || '').replace(/\{\{customer_name\}\}/g, r.name || 'clienta').replace(/\{\{[a-z_]+\}\}/gi, '');

        let status = 'SENT';
        try {
          await sendEmail({ to: r.email, subject, html });
          sent++;
        } catch (e) {
          status = 'FAILED';
          failed++;
          console.error('Broadcast send error (non-fatal) for', r.email, ':', e.message);
        }

        await sql`
          INSERT INTO email_campaign_logs (recipient_email, recipient_name, template_slug, coupon_included, status)
          VALUES (${r.email}, ${r.name || null}, ${template_slug}, ${coupon_included || null}, ${status})
        `;
      }
      await logAdminAction(req, admin.sub, 'broadcast', String(template_slug), { sent, failed });
      return res.status(200).json({ success: true, sent, failed });
    }

    if (action === 'mark_delivered') {
      const { order_number } = body;
      if (!order_number) {
        return res.status(400).json({ success: false, error: 'order_number es requerido' });
      }

      await sql`
        UPDATE orders SET shipping_status = 'DELIVERED', payment_status = 'PAID', updated_at = now()
        WHERE order_number = ${order_number}
      `;

      await sql`
        UPDATE customer_digital_access
        SET is_unlocked = true,
            unlocked_at = now(),
            payment_status = 'PAID',
            guides_unlocked = '["1_Guia_Diario_Ritual_30_Dias_KIVANELI.pdf","2_Guia_Secretos_Fitocosmetica_KIVANELI.pdf","3_Guia_Protocolo_Mirada_Radiante_KIVANELI.pdf"]'::jsonb
        WHERE order_id = ${order_number}
      `;

      await logAdminAction(req, admin.sub, 'mark_delivered', String(order_number));
      return res.status(200).json({ success: true, order_number });
    }

    if (action === 'upload_media') {
      const BLOB_TOKEN = process.env.BLOBKIVANELI_READ_WRITE_TOKEN;
      const { filename, content_type, data_base64, media_type } = body;
      if (!filename || !content_type || !data_base64) {
        return res.status(400).json({ success: false, error: 'filename, content_type y data_base64 son requeridos' });
      }
      if (!BLOB_TOKEN) {
        return sendSafeError(res, new Error('Missing BLOBKIVANELI_READ_WRITE_TOKEN'), 'admin-actions:upload');
      }

      const kind = media_type === 'video' ? 'video' : 'image';
      const validPrefix = kind === 'video' ? 'video/' : 'image/';
      if (!String(content_type).startsWith(validPrefix)) {
        return res.status(400).json({ success: false, error: `El archivo debe ser de tipo ${validPrefix}*` });
      }

      const buffer = Buffer.from(data_base64, 'base64');
      if (buffer.length > UPLOAD_MAX_BYTES[kind]) {
        return res.status(400).json({ success: false, error: `Archivo demasiado grande (máx ${(UPLOAD_MAX_BYTES[kind] / (1024 * 1024)).toFixed(1)}MB)` });
      }

      const safeName = String(filename).replace(/[^a-zA-Z0-9._-]/g, '_');
      const blob = await put(`products/${kind}s/${Date.now()}-${safeName}`, buffer, {
        access: 'public',
        contentType: content_type,
        token: BLOB_TOKEN,
        addRandomSuffix: true
      });

      await logAdminAction(req, admin.sub, 'upload_media', safeName, { kind });
      return res.status(200).json({ success: true, url: blob.url });
    }

    if (action === 'delete_order') {
      const { order_number } = body;
      if (!order_number) {
        return res.status(400).json({ success: false, error: 'order_number es requerido' });
      }
      await sql`DELETE FROM orders WHERE order_number = ${order_number}`;
      await logAdminAction(req, admin.sub, 'delete_order', String(order_number));
      return res.status(200).json({ success: true, order_number });
    }

    if (action === 'delete_coupon') {
      const { id } = body;
      if (!id) {
        return res.status(400).json({ success: false, error: 'id es requerido' });
      }
      await sql`DELETE FROM discount_coupons WHERE id = ${id}`;
      await logAdminAction(req, admin.sub, 'delete_coupon', String(id));
      return res.status(200).json({ success: true, id });
    }

    if (action === 'delete_customer') {
      const { email } = body;
      if (!email) {
        return res.status(400).json({ success: false, error: 'email es requerido' });
      }
      const normEmail = String(email).toLowerCase().trim();
      await sql`DELETE FROM customers WHERE email = ${normEmail}`;
      await logAdminAction(req, admin.sub, 'delete_customer', normEmail);
      return res.status(200).json({ success: true, email: normEmail });
    }

    if (action === 'save_pixel_config') {
      const { meta_pixel_id, tiktok_pixel_id, google_ads_id, ga4_measurement_id } = body;
      const config = {
        META_PIXEL_ID: String(meta_pixel_id || '').trim(),
        TIKTOK_PIXEL_ID: String(tiktok_pixel_id || '').trim(),
        GOOGLE_ADS_ID: String(google_ads_id || '').trim(),
        GA4_MEASUREMENT_ID: String(ga4_measurement_id || '').trim()
      };
      await sql`
        INSERT INTO site_settings (key, value, updated_at)
        VALUES ('pixel_config', ${JSON.stringify(config)}::jsonb, now())
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
      `;
      await logAdminAction(req, admin.sub, 'save_pixel_config', 'pixel_config');
      return res.status(200).json({ success: true, config });
    }

    if (action === 'cancel_order') {
      const { order_number } = body;
      if (!order_number) {
        return res.status(400).json({ success: false, error: 'order_number es requerido' });
      }
      const dropeaCancelResult = await cancelDropeaOrder(order_number);
      await logAdminAction(req, admin.sub, 'cancel_order', String(order_number));
      return res.status(200).json({ success: true, order_number, dropea_cancel_result: dropeaCancelResult });
    }

    return res.status(400).json({ success: false, error: `Unknown action: ${action}` });
  } catch (error) {
    return sendSafeError(res, error, 'admin-actions');
  }
};
