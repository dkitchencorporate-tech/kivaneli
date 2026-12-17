// Consolidated Vercel Serverless Function: Order creation (COD + Stripe Checkout)

const { getQueryParam, sendSafeError } = require('../lib/_security');

const ROUTES = {
  cod: require('../lib/handlers/dropea-order'),
  stripe: require('../lib/handlers/create-checkout-session')
};

const PATH_FALLBACK = {
  '/api/dropea-order': 'cod',
  '/api/create-checkout-session': 'stripe'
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
    return sendSafeError(res, err, 'api/orders');
  }
};
