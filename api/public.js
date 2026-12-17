// Consolidated Vercel Serverless Function: Public storefront endpoints

const { getQueryParam, sendSafeError } = require('../lib/_security');

const ROUTES = {
  products: require('../lib/handlers/products'),
  customer: require('../lib/handlers/customer-actions')
};

const PATH_FALLBACK = {
  '/api/products': 'products',
  '/api/customer-actions': 'customer'
};

module.exports = async (req, res) => {
  try {
    let route = getQueryParam(req, 'route');
    if (!route && req.url) {
      const pathOnly = req.url.split('?')[0].replace(/\/+$/, '');
      route = PATH_FALLBACK[pathOnly] || '';
    }
    const handler = ROUTES[route];
    if (!handler) {
      return res.status(404).json({ success: false, error: 'Route not found' });
    }
    return await handler(req, res);
  } catch (err) {
    return sendSafeError(res, err, 'api/public');
  }
};
