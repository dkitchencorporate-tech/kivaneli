// Handler: Dropea Catalog Sync & Product Management Bridge

const https = require('https');
const { requireAdmin } = require('../_auth');
const { applyCors, logAdminAction, sendSafeError, getQueryParam } = require('../_security');

const DROPEA_STORE_ID = parseInt(process.env.DROPEA_STORE_ID || '18516', 10);

function getDropeaToken() {
  if (!process.env.DROPEA_API_TOKEN) {
    throw new Error('Missing required env var DROPEA_API_TOKEN');
  }
  return process.env.DROPEA_API_TOKEN;
}

function requestDropea(method, path, body = null) {
  const token = getDropeaToken();
  return new Promise((resolve) => {
    const postData = body ? JSON.stringify(body) : null;
    const req = https.request({
      hostname: 'es.public-api.dropea.com',
      path,
      method,
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
        'Content-Type': 'application/json'
      },
      timeout: 8000
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(d) });
        } catch (e) {
          resolve({ status: res.statusCode, raw: d });
        }
      });
    });
    req.on('error', err => resolve({ error: err.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 'TIMEOUT' }); });
    if (postData) req.write(postData);
    req.end();
  });
}

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'GET, POST, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const admin = await requireAdmin(req);
    const action = getQueryParam(req, 'action') || 'list_shop_products';

    if (action === 'list_shop_products') {
      const resp = await requestDropea('GET', `/dropshipper/shops/${DROPEA_STORE_ID}/products`);
      return res.status(200).json(resp.data || { success: false, error: resp.error || 'Error consultando Dropea' });
    }

    if (action === 'search_catalog') {
      const q = getQueryParam(req, 'q') || '';
      const resp = await requestDropea('GET', `/dropshipper/products?search=${encodeURIComponent(q)}&limit=20`);
      return res.status(200).json(resp.data || { success: false, error: resp.error || 'Error buscando en Dropea' });
    }

    if (action === 'link_product' && req.method === 'POST') {
      const { product_id, variant_id, sku } = req.body || {};
      const resp = await requestDropea('POST', `/dropshipper/shops/${DROPEA_STORE_ID}/products/link`, {
        product_id,
        variant_mapping: [{
          variant_id,
          sku,
          action: 'LINK',
          external_variant_id: String(variant_id)
        }]
      });
      await logAdminAction(req, admin.sub, 'dropea_link_product', String(product_id || ''));
      return res.status(200).json(resp.data || { success: false, error: resp.error || 'Error vinculando producto' });
    }

    if (action === 'unlink_product' && req.method === 'POST') {
      const { product_id } = req.body || {};
      const resp = await requestDropea('POST', `/dropshipper/shops/${DROPEA_STORE_ID}/products/unlink`, { product_id });
      await logAdminAction(req, admin.sub, 'dropea_unlink_product', String(product_id || ''));
      return res.status(200).json(resp.data || { success: false, error: resp.error || 'Error desvinculando producto' });
    }

    if (action === 'shop_status') {
      const resp = await requestDropea('GET', `/dropshipper/shops/${DROPEA_STORE_ID}`);
      return res.status(200).json(resp.data || { success: false, error: resp.error || 'Error consultando tienda' });
    }

    return res.status(400).json({ success: false, error: 'Unknown action' });
  } catch (e) {
    return sendSafeError(res, e, 'dropea-catalog');
  }
};
