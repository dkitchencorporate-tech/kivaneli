// Consolidated Vercel Serverless Function: Admin endpoints & cron stock alerts

const { getQueryParam, sendSafeError } = require('../lib/_security');

const ROUTES = {
  login: require('../lib/handlers/admin-login'),
  data: require('../lib/handlers/admin-data'),
  actions: require('../lib/handlers/admin-actions'),
  products: require('../lib/handlers/admin-products'),
  'dropea-catalog': require('../lib/handlers/dropea-catalog')
};

const PATH_FALLBACK = {
  '/api/admin-login': 'login',
  '/api/admin-data': 'data',
  '/api/admin-actions': 'actions',
  '/api/admin-products': 'products',
  '/api/dropea-catalog': 'dropea-catalog'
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
    return sendSafeError(res, err, 'api/admin');
  }
};
