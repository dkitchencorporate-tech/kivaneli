// Handler: Admin write actions + daily Dropea stock alert cron

const { sql } = require('../_db');
const { requireAdmin } = require('../_auth');
const {
  cancelDropeaOrder,
  confirmDropeaOrder,
  dispatchOrderToDropea,
  getDropeaOrderDetails,
  getShopStockLevels,
  parseInsufficientBalanceMessage,
  syncWalletTrackerFromDropea
} = require('../_dropea');
const { sendEmail, sendReferralRewardEmail, sendWalletInsufficientAlert, escapeHtml } = require('../_email');
const { checkStaleCodOrders, isMadridDaytime, getMadridHour } = require('../_stale-cod');
const { creditReferralIfAny } = require('../_customers');
const { ensureSecuritySchema, applyCors, logAdminAction, sendSafeError, timingSafeTextEqual, getQueryParam } = require('../_security');
const { put } = require('@vercel/blob');

const ADMIN_ALERT_EMAIL = process.env.ADMIN_ALERT_EMAIL || 'beauty@kivaneli.es';
const LOW_STOCK_THRESHOLD = 15;
const UPLOAD_MAX_BYTES = { image: 3 * 1024 * 1024, video: 3 * 1024 * 1024 };

function computeStockTransitions(shopItems, products, lowThreshold = LOW_STOCK_THRESHOLD) {
  if (!Array.isArray(shopItems) || shopItems.length === 0) {
    return { checked: products.length, skipped: true, updates: [], outOfStock: [], lowStock: [], restocked: [] };
  }

  const stockByVariantId = new Map();
  const stockByProductId = new Map();

  for (const item of shopItems) {
    const variants = Array.isArray(item && item.variants) ? item.variants : [];
    let totalVariantStock = 0;
    let hasVariant = false;

    for (const v of variants) {
      if (!v) continue;
      const vid = v.variant_id != null ? v.variant_id : v.id;
      const vStock = Number(v.stock != null ? v.stock : 0);
      if (vid != null) {
        stockByVariantId.set(Number(vid), vStock);
      }
      totalVariantStock += vStock;
      hasVariant = true;
    }

    if (item && item.id != null) {
      if (hasVariant) {
        stockByProductId.set(Number(item.id), totalVariantStock);
      } else if (item.stock != null) {
        stockByProductId.set(Number(item.id), Number(item.stock));
      }
    }
  }

  const updates = [];
  const outOfStock = [];
  const lowStock = [];
  const restocked = [];
  const effectiveInStockByVariantId = new Map();

  for (const p of products) {
    if (Array.isArray(p.bundle_items) && p.bundle_items.length > 0) continue;

    let stock = null;
    if (p.dropea_variant_id != null && stockByVariantId.has(Number(p.dropea_variant_id))) {
      stock = stockByVariantId.get(Number(p.dropea_variant_id));
    } else if (p.dropea_product_id != null && stockByProductId.has(Number(p.dropea_product_id))) {
      stock = stockByProductId.get(Number(p.dropea_product_id));
    }

    const effectiveInStock = stock != null ? stock > 0 : !!p.in_stock;
    if (p.dropea_variant_id != null) {
      effectiveInStockByVariantId.set(Number(p.dropea_variant_id), effectiveInStock);
    }

    if (stock == null) continue;

    if (stock <= 0 && p.in_stock) {
      updates.push({ slug: p.slug, in_stock: false });
      outOfStock.push({ name: p.name, stock });
    } else if (stock > 0 && !p.in_stock) {
      updates.push({ slug: p.slug, in_stock: true });
      restocked.push({ name: p.name, stock });
    }

    if (stock > 0 && stock < lowThreshold) {
      lowStock.push({ name: p.name, stock });
    }
  }

  for (const p of products) {
    if (!Array.isArray(p.bundle_items) || p.bundle_items.length === 0) continue;

    let hasAnyInDropea = false;
    let allComponentsAvailable = true;

    for (const comp of p.bundle_items) {
      const vid = Number(comp && comp.dropea_variant_id);
      const reqQty = Math.max(1, Number((comp && comp.quantity) || 1));

      if (stockByVariantId.has(vid)) {
        hasAnyInDropea = true;
        if (stockByVariantId.get(vid) < reqQty) {
          allComponentsAvailable = false;
        }
      } else if (effectiveInStockByVariantId.has(vid)) {
        if (!effectiveInStockByVariantId.get(vid)) {
          allComponentsAvailable = false;
        }
      } else {
        allComponentsAvailable = false;
      }
    }

    if (!hasAnyInDropea) continue;

    if (!allComponentsAvailable && p.in_stock) {
      updates.push({ slug: p.slug, in_stock: false });
      outOfStock.push({ name: p.name, stock: 0 });
    } else if (allComponentsAvailable && !p.in_stock) {
      updates.push({ slug: p.slug, in_stock: true });
      restocked.push({ name: p.name, stock: null });
    }
  }

  return { checked: products.length, skipped: false, updates, outOfStock, lowStock, restocked };
}

async function runStockAlertCheck() {
  const [shopItems, products] = await Promise.all([
    getShopStockLevels(),
    sql`SELECT slug, name, dropea_product_id, dropea_variant_id, bundle_items, in_stock, is_active FROM products WHERE is_active = true`
  ]);

  const result = computeStockTransitions(shopItems, products, LOW_STOCK_THRESHOLD);
  if (result.skipped) {
    return { checked: result.checked, skipped: true, outOfStock: [], lowStock: [], restocked: [] };
  }

  for (const upd of result.updates) {
    await sql`UPDATE products SET in_stock = ${upd.in_stock}, updated_at = now() WHERE slug = ${upd.slug}`;
  }

  if (result.outOfStock.length || result.lowStock.length || result.restocked.length) {
    const rows = [
      ...result.outOfStock.map(p => `<li><strong>${escapeHtml(p.name)}</strong> — AGOTADO (marcado automáticamente como no disponible)</li>`),
      ...result.restocked.map(p => `<li><strong>${escapeHtml(p.name)}</strong> — REPUESTO (marcado automáticamente como disponible${p.stock != null ? `, ${p.stock} uds` : ''})</li>`),
      ...result.lowStock.map(p => `<li><strong>${escapeHtml(p.name)}</strong> — stock bajo: quedan ${p.stock} unidades</li>`)
    ].join('');
    try {
      await sendEmail({
        to: ADMIN_ALERT_EMAIL,
        subject: `⚠️ Alerta de stock KIVANELI (${result.outOfStock.length} agotados, ${result.lowStock.length} bajos, ${result.restocked.length} repuestos)`,
        html: `<div style="font-family:Arial,sans-serif;"><h3>Revisión diaria de stock Dropea</h3><ul>${rows}</ul></div>`
      });
    } catch (e) {
      console.error('Stock alert email error (non-fatal):', e.message);
    }
  }

  return {
    checked: result.checked,
    outOfStock: result.outOfStock,
    lowStock: result.lowStock,
    restocked: result.restocked
  };
}

async function handler(req, res) {
  applyCors(req, res, { methods: 'GET, POST, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();

  const queryAction = getQueryParam(req, 'action');
  if (req.method === 'GET' && (queryAction === 'check_stock_alerts' || queryAction === 'check_stale_cod')) {
    const rawAuth = req.headers['authorization'] || req.headers['Authorization'] || '';
    const auth = Array.isArray(rawAuth) ? rawAuth[0] : String(rawAuth);
    const expected = process.env.CRON_SECRET ? `Bearer ${process.env.CRON_SECRET}` : '';
    if (!expected || !timingSafeTextEqual(auth, expected)) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }
    try {
      if (queryAction === 'check_stale_cod') {
        const staleResult = await checkStaleCodOrders();
        return res.status(200).json({ success: true, staleCod: staleResult });
      }
      const [result, staleCod] = await Promise.all([
        runStockAlertCheck(),
        checkStaleCodOrders().catch((e) => ({ error: e.message }))
      ]);
      return res.status(200).json({ success: true, ...result, staleCod });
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
      const BATCH_SIZE = 3;

      for (let i = 0; i < list.length; i += BATCH_SIZE) {
        const batch = list.slice(i, i + BATCH_SIZE);
        const batchResults = await Promise.allSettled(
          batch.map(async (r) => {
            const safeNameHtml = escapeHtml(r.name || 'clienta');
            const safeCouponHtml = escapeHtml(coupon_included || '');
            const html = template.html_body
              .replace(/\{\{customer_name\}\}/g, safeNameHtml)
              .replace(/\{\{referrer_name\}\}/g, safeNameHtml)
              .replace(/\{\{recovery_discount_code\}\}/g, safeCouponHtml)
              .replace(/\{\{voucher_code\}\}/g, safeCouponHtml)
              .replace(/\{\{vip_code\}\}/g, safeCouponHtml)
              .replace(/\{\{referral_code\}\}/g, safeCouponHtml)
              .replace(/\{\{[a-z_]+\}\}/gi, '');
            const subject = (template.subject || '').replace(/\{\{customer_name\}\}/g, r.name || 'clienta').replace(/\{\{[a-z_]+\}\}/gi, '');

            let status = 'SENT';
            try {
              await sendEmail({ to: r.email, subject, html });
            } catch (e) {
              status = 'FAILED';
              console.error('Broadcast send error (non-fatal) for', r.email, ':', e.message);
            }

            await sql`
              INSERT INTO email_campaign_logs (recipient_email, recipient_name, template_slug, coupon_included, status)
              VALUES (${r.email}, ${r.name || null}, ${template_slug}, ${coupon_included || null}, ${status})
            `;
            return status;
          })
        );

        for (const item of batchResults) {
          if (item.status === 'fulfilled' && item.value === 'SENT') {
            sent++;
          } else {
            failed++;
          }
        }
      }
      await logAdminAction(req, admin.sub, 'broadcast', String(template_slug), { sent, failed, total: list.length });
      return res.status(200).json({ success: true, sent, failed, total: list.length });
    }

    if (action === 'mark_delivered') {
      const { order_number } = body;
      if (!order_number) {
        return res.status(400).json({ success: false, error: 'order_number es requerido' });
      }

      const [updated] = await sql`
        UPDATE orders SET shipping_status = 'DELIVERED', payment_status = 'PAID', updated_at = now()
        WHERE order_number = ${order_number}
        RETURNING order_number, customer_email, referral_code_used
      `;

      await sql`
        UPDATE customer_digital_access
        SET is_unlocked = true,
            unlocked_at = now(),
            payment_status = 'PAID',
            guides_unlocked = '["1_Guia_Diario_Ritual_30_Dias_KIVANELI.pdf","2_Guia_Secretos_Fitocosmetica_KIVANELI.pdf","3_Guia_Protocolo_Mirada_Radiante_KIVANELI.pdf"]'::jsonb
        WHERE order_id = ${order_number}
      `;

      let referralCredit = null;
      if (updated && updated.referral_code_used) {
        try {
          referralCredit = await creditReferralIfAny({
            referralCodeUsed: updated.referral_code_used,
            buyerEmail: updated.customer_email,
            orderNumber: updated.order_number
          });
          if (referralCredit && referralCredit.referrerEmail) {
            await sendReferralRewardEmail({
              to: referralCredit.referrerEmail,
              referrerName: referralCredit.referrerName,
              rewardCode: referralCredit.rewardCode,
              orderNumber: updated.order_number
            });
          }
        } catch (refErr) {
          console.error('Manual delivery referral reward error (non-fatal):', refErr.message);
        }
      }

      await logAdminAction(req, admin.sub, 'mark_delivered', String(order_number));
      return res.status(200).json({ success: true, order_number, referral_rewarded: !!referralCredit });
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
      const { meta_pixel_id, tiktok_pixel_id, google_ads_id, ga4_measurement_id, meta_capi_token } = body;
      const [prevRow] = await sql`SELECT value FROM site_settings WHERE key = 'pixel_config'`;
      const prev = (prevRow && prevRow.value && typeof prevRow.value === 'object') ? prevRow.value : {};
      const nextToken = meta_capi_token !== undefined && String(meta_capi_token).trim() !== ''
        ? String(meta_capi_token).trim()
        : (prev.META_CAPI_TOKEN || '');
      const config = {
        META_PIXEL_ID: String(meta_pixel_id || '').trim(),
        TIKTOK_PIXEL_ID: String(tiktok_pixel_id || '').trim(),
        GOOGLE_ADS_ID: String(google_ads_id || '').trim(),
        GA4_MEASUREMENT_ID: String(ga4_measurement_id || '').trim(),
        META_CAPI_TOKEN: nextToken
      };
      await sql`
        INSERT INTO site_settings (key, value, updated_at)
        VALUES ('pixel_config', ${JSON.stringify(config)}::jsonb, now())
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
      `;
      await logAdminAction(req, admin.sub, 'save_pixel_config', 'pixel_config');
      return res.status(200).json({
        success: true,
        config: {
          META_PIXEL_ID: config.META_PIXEL_ID,
          TIKTOK_PIXEL_ID: config.TIKTOK_PIXEL_ID,
          GOOGLE_ADS_ID: config.GOOGLE_ADS_ID,
          GA4_MEASUREMENT_ID: config.GA4_MEASUREMENT_ID,
          META_CAPI_CONFIGURED: !!(process.env.META_CAPI_TOKEN || config.META_CAPI_TOKEN)
        }
      });
    }

    if (action === 'confirm_order' || action === 'process_order_now') {
      const { order_number } = body;
      if (!order_number) {
        return res.status(400).json({ success: false, error: 'order_number es requerido' });
      }

      await ensureSecuritySchema();
      const [order] = await sql`
        SELECT * FROM orders WHERE order_number = ${order_number}
      `;
      if (!order) {
        return res.status(404).json({ success: false, error: 'Pedido no encontrado' });
      }

      // Case A: order was never created in Dropea yet -> create + confirm in one click without re-entering data
      if (!order.dropea_order_id) {
        const dispatch = await dispatchOrderToDropea(order_number, { forceConfirm: true });
        if (dispatch.insufficientBalance) {
          try {
            await sendWalletInsufficientAlert({
              order,
              dropeaOrderId: dispatch.dropeaOrderId,
              failureMessage: dispatch.walletFailureMessage,
              requestedAmount: dispatch.walletRequested,
              availableAmount: dispatch.walletAvailable,
              shortfallAmount: dispatch.walletShortfall
            });
          } catch (_) {}
          const needTxt = dispatch.walletShortfall != null ? dispatch.walletShortfall.toFixed(2).replace('.', ',') + ' €' : 'saldo';
          return res.status(409).json({
            success: false,
            code: 'INSUFFICIENT_BALANCE',
            available: dispatch.walletAvailable,
            requested: dispatch.walletRequested,
            shortfall: dispatch.walletShortfall,
            dropea_order_id: dispatch.dropeaOrderId,
            error: `Pendiente de saldo en Dropea: recarga al menos ${needTxt} (${dispatch.walletFailureMessage}). El pedido ya quedó guardado en Dropea #${dispatch.dropeaOrderId || '—'}.`
          });
        }
        if (dispatch.dropeaStatus !== 'SYNCED_AND_CONFIRMED') {
          return res.status(502).json({
            success: false,
            error: 'No se pudo crear o confirmar el pedido en Dropea todavía.',
            dropea_response: dispatch.dropeaResponse || dispatch.confirmResponse
          });
        }
        await logAdminAction(req, admin.sub, action, String(order_number), { dropea_order_id: dispatch.dropeaOrderId });
        return res.status(200).json({
          success: true,
          order_number,
          dropea_order_id: dispatch.dropeaOrderId,
          shipping_status: 'CONFIRMED'
        });
      }

      // Case B: already created in Dropea (PENDING / WALLET_INSUFFICIENT) -> confirm directly
      const confirmRes = await confirmDropeaOrder(order.dropea_order_id, order.order_number);
      const confirmedOk = confirmRes &&
        confirmRes.status >= 200 && confirmRes.status < 300 &&
        confirmRes.data && confirmRes.data.success;
      const failureCode = confirmRes && confirmRes.data && confirmRes.data.failure && confirmRes.data.failure.code;

      if (!confirmedOk) {
        const msg = (confirmRes && confirmRes.data && confirmRes.data.failure && confirmRes.data.failure.message) ||
          (confirmRes && confirmRes.data && confirmRes.data.message) ||
          (confirmRes && confirmRes.error) ||
          'Dropea rechazó la confirmación del pedido';

        if (failureCode === 'INSUFFICIENT_BALANCE') {
          const parsed = parseInsufficientBalanceMessage(msg);
          await sql`
            UPDATE orders
            SET shipping_status = 'WALLET_INSUFFICIENT',
                dropea_cost_required = COALESCE(${parsed.requested}, dropea_cost_required),
                updated_at = now()
            WHERE order_number = ${order_number}
          `;
          if (parsed.available != null) {
            await syncWalletTrackerFromDropea({ available: parsed.available });
          }
          try {
            await sendWalletInsufficientAlert({
              order,
              dropeaOrderId: order.dropea_order_id,
              failureMessage: msg,
              requestedAmount: parsed.requested,
              availableAmount: parsed.available,
              shortfallAmount: parsed.shortfall
            });
          } catch (_) {}
          const needTxt = parsed.shortfall != null ? parsed.shortfall.toFixed(2).replace('.', ',') + ' €' : 'saldo';
          return res.status(409).json({
            success: false,
            code: 'INSUFFICIENT_BALANCE',
            available: parsed.available,
            requested: parsed.requested,
            shortfall: parsed.shortfall,
            error: `Pendiente de saldo en Dropea: recarga al menos ${needTxt} (${msg}).`
          });
        }

        return res.status(502).json({ success: false, error: msg, dropea_response: confirmRes });
      }

      await sql`
        UPDATE orders SET shipping_status = 'CONFIRMED', updated_at = now()
        WHERE order_number = ${order_number}
      `;
      if (order.payment_method !== 'COD' && Number(order.dropea_cost_required || 0) > 0) {
        await syncWalletTrackerFromDropea({ deductConfirmedCost: Number(order.dropea_cost_required) });
      }
      await logAdminAction(req, admin.sub, action, String(order_number), { dropea_order_id: order.dropea_order_id });
      return res.status(200).json({
        success: true,
        order_number,
        dropea_order_id: order.dropea_order_id,
        shipping_status: 'CONFIRMED'
      });
    }

    if (action === 'update_wallet_tracker') {
      const mode = String(body.mode || 'set_balance');
      const amount = parseFloat(body.amount);
      if (!Number.isFinite(amount) || amount < 0) {
        return res.status(400).json({ success: false, error: 'Introduce un importe válido (>= 0 €).' });
      }
      const [existing] = await sql`SELECT value FROM site_settings WHERE key = 'dropea_wallet_tracker'`;
      const prev = (existing && existing.value && typeof existing.value === 'object') ? existing.value : {};
      let estimatedBalance = Number(prev.estimated_balance || 0);
      let totalWithdrawn = Number(prev.total_withdrawn || 0);
      let lastTopupEur = Number(prev.last_topup_eur || 0);

      if (mode === 'add_topup') {
        estimatedBalance = parseFloat((estimatedBalance + amount).toFixed(2));
        lastTopupEur = parseFloat(amount.toFixed(2));
      } else if (mode === 'record_withdrawal') {
        estimatedBalance = Math.max(0, parseFloat((estimatedBalance - amount).toFixed(2)));
        totalWithdrawn = parseFloat((totalWithdrawn + amount).toFixed(2));
      } else {
        estimatedBalance = parseFloat(amount.toFixed(2));
      }

      const nextVal = {
        estimated_balance: estimatedBalance,
        total_withdrawn: totalWithdrawn,
        last_topup_eur: lastTopupEur,
        source: 'manual',
        updated_by: admin.sub,
        updated_at: new Date().toISOString()
      };
      await sql`
        INSERT INTO site_settings (key, value, updated_at)
        VALUES ('dropea_wallet_tracker', ${JSON.stringify(nextVal)}::jsonb, now())
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
      `;
      await logAdminAction(req, admin.sub, 'update_wallet_tracker', mode, { amount, estimatedBalance, totalWithdrawn });
      return res.status(200).json({ success: true, walletTracker: nextVal });
    }

    if (action === 'refresh_order_reliability') {
      const { order_number } = body;
      if (!order_number) {
        return res.status(400).json({ success: false, error: 'order_number es requerido' });
      }

      await ensureSecuritySchema();
      const [order] = await sql`
        SELECT order_number, dropea_order_id FROM orders WHERE order_number = ${order_number}
      `;
      if (!order) {
        return res.status(404).json({ success: false, error: 'Pedido no encontrado' });
      }
      if (!order.dropea_order_id) {
        return res.status(400).json({ success: false, error: 'Este pedido no tiene dropea_order_id asignado' });
      }

      const details = await getDropeaOrderDetails(order.dropea_order_id, { includeReliability: true });
      if (!details.ok) {
        const errMsg = (details.raw && details.raw.message) ||
          (typeof details.raw === 'string' ? details.raw : 'No se pudo consultar la fiabilidad en Dropea');
        return res.status(502).json({ success: false, error: errMsg, status: details.status });
      }

      const relJson = details.reliability ? JSON.stringify(details.reliability) : null;
      const trackingCode = (details.data && details.data.tracking_number) || null;
      const trackingUrl = (details.data && details.data.tracking_url) || null;

      await sql`
        UPDATE orders
        SET dropea_reliability = COALESCE(${relJson}::jsonb, dropea_reliability),
            estimated_profit = COALESCE(${details.estimated_profit}, estimated_profit),
            tracking_code = COALESCE(${trackingCode}, tracking_code),
            tracking_url = COALESCE(${trackingUrl}, tracking_url),
            updated_at = now()
        WHERE order_number = ${order_number}
      `;

      await logAdminAction(req, admin.sub, 'refresh_order_reliability', String(order_number), {
        dropea_order_id: order.dropea_order_id,
        level: (details.reliability && details.reliability.level) || null
      });

      return res.status(200).json({
        success: true,
        order_number,
        dropea_reliability: details.reliability,
        estimated_profit: details.estimated_profit,
        expenses_breakdown: details.expenses_breakdown
      });
    }

    if (action === 'set_card_landings_status') {
      const enabled = !!body.enabled;
      const clearPause = body.clear_wallet_pause !== false;
      const [existing] = await sql`SELECT value FROM site_settings WHERE key = 'cod_landings_card_config'`;
      const prev = (existing && existing.value && typeof existing.value === 'object') ? existing.value : {};
      const nextCfg = {
        ...prev,
        enabled,
        wallet_paused_reason: (enabled && clearPause) ? null : (prev.wallet_paused_reason || null),
        updated_by: admin.sub,
        updated_at: new Date().toISOString()
      };
      await sql`
        INSERT INTO site_settings (key, value, updated_at)
        VALUES ('cod_landings_card_config', ${JSON.stringify(nextCfg)}::jsonb, now())
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
      `;
      await logAdminAction(req, admin.sub, 'set_card_landings_status', 'cod_landings_card_config', { enabled });
      return res.status(200).json({ success: true, config: nextCfg });
    }

    if (action === 'resolve_support_inquiry') {
      const id = parseInt(body.id, 10);
      if (!id) return res.status(400).json({ success: false, error: 'id es requerido' });
      const nextStatus = body.status === 'OPEN' ? 'OPEN' : 'RESOLVED';
      await ensureSecuritySchema();
      const [row] = await sql`
        UPDATE support_inquiries
        SET status = ${nextStatus},
            resolved_at = ${nextStatus === 'RESOLVED' ? new Date().toISOString() : null}
        WHERE id = ${id}
        RETURNING *
      `;
      await logAdminAction(req, admin.sub, 'resolve_support_inquiry', String(id), { status: nextStatus });
      return res.status(200).json({ success: true, inquiry: row });
    }

    if (action === 'delete_support_inquiry') {
      const id = parseInt(body.id, 10);
      if (!id) return res.status(400).json({ success: false, error: 'id es requerido' });
      await ensureSecuritySchema();
      await sql`DELETE FROM support_inquiries WHERE id = ${id}`;
      await logAdminAction(req, admin.sub, 'delete_support_inquiry', String(id));
      return res.status(200).json({ success: true, id });
    }

    if (action === 'paso0_multi_item_probe') {
      const { sendOrderToDropeaPublicApi, pollDropeaOperation, getDropeaOrderDetails } = require('../_dropea');
      const https = require('https');
      const cancelDirect = (id) => new Promise((resolve) => {
        const token = process.env.DROPEA_API_TOKEN;
        const req = https.request({
          hostname: 'es.public-api.dropea.com',
          path: `/dropshipper/orders/${encodeURIComponent(String(id))}/cancel`,
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json', 'Content-Length': 0 },
          timeout: 12000
        }, (r) => { let d = ''; r.on('data', c => d += c); r.on('end', () => resolve({ status: r.statusCode, raw: d })); });
        req.on('error', e => resolve({ error: e.message }));
        req.end();
      });

      const runCase = async (label, lineItems, total) => {
        const orderNum = `KIV-P0-${label}-${Date.now()}`;
        const orderData = {
          order_number: orderNum,
          payment_method: 'COD',
          customer_name: 'Prueba Paso0',
          customer_email: 'beauty@kivaneli.es',
          customer_phone: '+34600000000',
          customer_address: 'Calle Mayor 1',
          customer_city: 'Madrid',
          customer_province: 'Madrid',
          customer_zip: '28001'
        };
        const createRes = await sendOrderToDropeaPublicApi(orderData, lineItems);
        let dropeaId = createRes?.data?.order_id || createRes?.data?.data?.id || null;
        let opResult = null;
        const opId = createRes?.data?.operation_id || createRes?.data?.data?.operation_id || null;
        if (!dropeaId && opId) {
          opResult = await pollDropeaOperation(opId);
          dropeaId = opResult?.result?.order_id || opResult?.result?.id || null;
        }
        let detail = null;
        let cancelRes = null;
        if (dropeaId) {
          detail = await getDropeaOrderDetails(dropeaId, { includeReliability: false });
          cancelRes = await cancelDirect(dropeaId);
        }
        return {
          label,
          order_number: orderNum,
          create_status: createRes.status,
          create_data: createRes.data || createRes.raw,
          op_status: opResult?.status || null,
          op_error: opResult?.error || null,
          dropea_order_id: dropeaId,
          expenses_breakdown: detail?.expenses_breakdown || null,
          estimated_profit: detail?.estimated_profit ?? null,
          items_count: detail?.data?.items?.length || detail?.data?.line_items?.length || null,
          cancel_status: cancelRes?.status || null
        };
      };

      const sameSupplier = await runCase('SAME36', [
        { variant_id: 46794, quantity: 1, unit_price: 29.99 },
        { variant_id: 44328, quantity: 1, unit_price: 23.99 }
      ], 53.98);

      const diffSupplier = await runCase('DIFF11_38', [
        { variant_id: 32057, quantity: 1, unit_price: 29.99 },
        { variant_id: 8865, quantity: 1, unit_price: 27.99 }
      ], 57.98);

      return res.status(200).json({ success: true, sameSupplier, diffSupplier });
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
}

handler.computeStockTransitions = computeStockTransitions;
handler.checkStaleCodOrders = checkStaleCodOrders;
handler.isMadridDaytime = isMadridDaytime;
handler.getMadridHour = getMadridHour;
module.exports = handler;
