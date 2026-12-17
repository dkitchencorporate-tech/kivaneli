// Consolidated Vercel Serverless Function: Payment & Logistics Webhooks (raw body preserved)

const { getQueryParam, readRawBodyBuffer, sendSafeError } = require('../lib/_security');

const SOURCES = {
  stripe: require('../lib/handlers/stripe-webhook'),
  dropea: require('../lib/handlers/dropea-webhook')
};

const PATH_FALLBACK = {
  '/api/stripe-webhook': 'stripe',
  '/api/dropea-webhook': 'dropea'
};

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method Not Allowed' });
  }
  try {
    let source = getQueryParam(req, 'source');
    if (!source && req.url) {
      const pathOnly = req.url.split('?')[0].replace(/\/+$/, '');
      source = PATH_FALLBACK[pathOnly] || '';
    }
    const handler = SOURCES[source];
    if (!handler) {
      return res.status(404).json({ success: false, error: 'Webhook source not found' });
    }
    const rawBodyBuffer = await readRawBodyBuffer(req);
    return await handler(req, res, rawBodyBuffer);
  } catch (err) {
    return sendSafeError(res, err, 'api/webhooks');
  }
};

module.exports.config = { api: { bodyParser: false } };
