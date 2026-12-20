// Shared Dropea dispatch logic — used by both the COD checkout path (api/dropea-order.js)
// and the Stripe payment-confirmation path (api/stripe-webhook.js), so a card order and a
// COD order end up shipped through Dropea exactly the same way.

const https = require('https');
const crypto = require('crypto');
const { sql } = require('./_db');

const DROPEA_STORE_ID = parseInt(process.env.DROPEA_STORE_ID || '18516', 10);

function getDropeaToken() {
  const token = process.env.DROPEA_API_TOKEN;
  if (!token) {
    throw new Error('Missing required env var DROPEA_API_TOKEN');
  }
  return token;
}

function generateOrderNumber() {
  const digits = crypto.randomInt(100000, 1000000);
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `KIV-${digits}-${suffix}`;
}

function resolveCarrierService(postalCode) {
  const zip = String(postalCode || '').trim();
  // Balearic Islands (07xxx) require GLS Baleares 24H service code ('96|1'); mainland uses '96|18'.
  if (zip.startsWith('07')) {
    return { carrier: 'GLS', service_type: '96|1' };
  }
  return { carrier: 'GLS', service_type: '96|18' };
}

// Allocates a target order total (after coupons/discounts) across Dropea line_items so that
// each line carries its true per-unit price (not lineTotal) and sum(unit_price * qty) matches
// targetTotalAmount to the cent without overcharging.
function allocateDropeaLinePrices(rawItems, targetTotalAmount) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) return [];

  if (targetTotalAmount == null || Number.isNaN(Number(targetTotalAmount))) {
    return rawItems.map(item => {
      const qty = Math.max(1, parseInt(item.quantity || 1, 10));
      const unitPrice = Math.max(0, +((item.rawLineCents || 0) / qty / 100).toFixed(2));
      return { variant_id: item.variant_id, quantity: qty, unit_price: unitPrice };
    });
  }

  const targetCents = Math.max(0, Math.round(parseFloat(targetTotalAmount) * 100));
  const rawSum = rawItems.reduce((s, x) => s + Math.max(0, x.rawLineCents || 0), 0);
  const totalQty = rawItems.reduce((s, x) => s + Math.max(1, parseInt(x.quantity || 1, 10)), 0);

  const lines = rawItems.map(item => {
    const qty = Math.max(1, parseInt(item.quantity || 1, 10));
    const exactLineCents = rawSum > 0
      ? targetCents * (Math.max(0, item.rawLineCents || 0) / rawSum)
      : targetCents * (qty / Math.max(1, totalQty));
    const idealUnit = exactLineCents / qty;
    const unitCents = Math.max(0, Math.floor(idealUnit + 1e-9));
    return {
      variant_id: item.variant_id,
      quantity: qty,
      unitCents,
      rem: idealUnit - unitCents
    };
  });

  let residual = targetCents - lines.reduce((s, l) => s + l.unitCents * l.quantity, 0);
  while (residual > 0) {
    let bestIdx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].quantity > residual) continue;
      if (
        bestIdx === -1 ||
        lines[i].rem > lines[bestIdx].rem + 1e-9 ||
        (Math.abs(lines[i].rem - lines[bestIdx].rem) <= 1e-9 && lines[i].quantity < lines[bestIdx].quantity)
      ) {
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;
    lines[bestIdx].unitCents += 1;
    lines[bestIdx].rem -= 1;
    residual -= lines[bestIdx].quantity;
  }

  return lines.map(l => ({
    variant_id: l.variant_id,
    quantity: l.quantity,
    unit_price: +(l.unitCents / 100).toFixed(2)
  }));
}

// Resolve the cart's items into real Dropea line_items, expanding any bundle product
// (e.g. "Pack Ritual 3-en-1") into its individual component variants — Dropea has no
// concept of a Kivaneli bundle, it only ships real, individually stocked variant_ids.
async function resolveDropeaLineItems(cartItems, fallback) {
  const targetTotal = fallback && fallback.total_amount;

  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    const qty = Math.max(1, parseInt((fallback && fallback.items_count) || 1, 10));
    const rawLineCents = Math.max(0, Math.round(parseFloat(targetTotal || 0) * 100));
    return allocateDropeaLinePrices([{
      variant_id: parseInt((fallback && fallback.dropea_variant_id) || 32674, 10),
      quantity: qty,
      rawLineCents
    }], targetTotal);
  }

  const rawItems = [];
  for (const item of cartItems) {
    const quantity = Math.max(1, parseInt(item.quantity || 1, 10));
    const lineTotal = parseFloat(item.price || 0);
    const itemUnitPrice = item.unit_price != null
      ? parseFloat(item.unit_price)
      : parseFloat((lineTotal / quantity).toFixed(2));
    const itemLineCents = Math.max(0, Math.round(itemUnitPrice * quantity * 100));

    let product = null;
    if (item.id) {
      const rows = await sql`SELECT dropea_variant_id, bundle_items FROM products WHERE slug = ${item.id}`;
      product = rows[0] || null;
    }

    if (product && product.bundle_items && product.bundle_items.length) {
      const expanded = product.bundle_items.map(comp => ({
        variant_id: parseInt(comp.dropea_variant_id, 10),
        quantity: Math.max(1, parseInt(comp.quantity || 1, 10)) * quantity
      }));
      const totalCompUnits = expanded.reduce((s, c) => s + c.quantity, 0);
      for (const comp of expanded) {
        const compLineCents = totalCompUnits > 0
          ? Math.round(itemLineCents * (comp.quantity / totalCompUnits))
          : 0;
        rawItems.push({
          variant_id: comp.variant_id,
          quantity: comp.quantity,
          rawLineCents: compLineCents
        });
      }
    } else {
      const variantId = parseInt((product && product.dropea_variant_id) || item.dropeaVariantId || 32674, 10);
      rawItems.push({ variant_id: variantId, quantity, rawLineCents: itemLineCents });
    }
  }
  return allocateDropeaLinePrices(rawItems, targetTotal);
}

function sendOrderToDropeaPublicApi(orderData, lineItems) {
  return new Promise((resolve) => {
    const nameParts = (orderData.customer_name || 'Clienta Kivaneli').trim().split(/\s+/);
    const firstName = nameParts[0] || 'Clienta';
    const lastName = nameParts.slice(1).join(' ') || 'Kivaneli';
    const { carrier, service_type } = resolveCarrierService(orderData.customer_zip);
    const idemKey = 'order-create-' + String(orderData.order_number || crypto.randomUUID()).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 200);

    const payloadObj = {
      store_id: DROPEA_STORE_ID,
      external_order_id: orderData.order_number,
      payment_method: orderData.payment_method === 'COD' ? 'COD' : 'PAID',
      carrier,
      service_type,
      customer_details: {
        name: orderData.customer_name,
        first_name: firstName,
        last_name: lastName,
        email: orderData.customer_email,
        phone: orderData.customer_phone,
        shipping_address: {
          first_name: firstName,
          last_name: lastName,
          address_line_1: orderData.customer_address,
          city: orderData.customer_city,
          state: orderData.customer_province || orderData.customer_city || 'Madrid',
          postal_code: orderData.customer_zip,
          country: 'ES'
        }
      },
      line_items: lineItems
    };

    if (orderData.utm && typeof orderData.utm === 'object') {
      const cleanUtm = {};
      for (const k of ['source', 'medium', 'campaign', 'content', 'term']) {
        const val = orderData.utm[k];
        if (typeof val === 'string' && val.trim()) {
          cleanUtm[k] = val.trim().slice(0, 120);
        }
      }
      if (Object.keys(cleanUtm).length > 0) {
        payloadObj.utm = cleanUtm;
      }
    }

    const dropeaBody = JSON.stringify(payloadObj);

    const token = getDropeaToken();
    const options = {
      hostname: 'es.public-api.dropea.com',
      path: '/dropshipper/orders',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Idempotency-Key': idemKey,
        'Content-Length': Buffer.byteLength(dropeaBody)
      },
      timeout: 17000
    };

    const req = https.request(options, (res) => {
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

    req.on('error', (err) => resolve({ error: err.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 'TIMEOUT' }); });
    req.write(dropeaBody);
    req.end();
  });
}

function getDropeaOperation(operationId) {
  return new Promise((resolve) => {
    const token = getDropeaToken();
    const req = https.request({
      hostname: 'es.public-api.dropea.com',
      path: `/dropshipper/operations/${encodeURIComponent(String(operationId))}`,
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json'
      },
      timeout: 4000
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(d) }); }
        catch (e) { resolve({ status: res.statusCode, raw: d }); }
      });
    });
    req.on('error', (err) => resolve({ error: err.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 'TIMEOUT' }); });
    req.end();
  });
}

async function pollDropeaOperation(operationId, { maxAttempts = 2, delayMs = 2500 } = {}) {
  if (!operationId) return { status: 'missing' };

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (attempt > 0 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
    const opRes = await getDropeaOperation(operationId);
    if (opRes.status === 401 || opRes.status === 403) {
      return { status: 'forbidden', httpStatus: opRes.status };
    }
    const op = opRes && opRes.data && opRes.data.data && typeof opRes.data.data === 'object'
      ? opRes.data.data
      : (opRes && opRes.data ? opRes.data : {});

    if (op.status === 'completed') {
      const dropeaOrderId =
        (op.result && op.result.data && op.result.data.id) ??
        (op.result && op.result.id) ??
        null;
      return { status: 'completed', dropeaOrderId, result: op.result };
    }
    if (op.status === 'failed') {
      return { status: 'failed', error: op.error || opRes.data };
    }
  }
  return { status: 'in_progress', operationId };
}

async function sendAndResolveDropeaOrder(orderData, lineItems) {
  const dropeaRes = await sendOrderToDropeaPublicApi(orderData, lineItems);

  if (dropeaRes && dropeaRes.data && dropeaRes.data.success && dropeaRes.data.data && dropeaRes.data.data.id != null) {
    return {
      dropeaOrderId: dropeaRes.data.data.id,
      dropeaRes,
      asyncOperation: null
    };
  }

  if (dropeaRes && dropeaRes.status === 504) {
    const operationId =
      (dropeaRes.data && dropeaRes.data.operation_id) ||
      (dropeaRes.data && dropeaRes.data.data && dropeaRes.data.data.operation_id) ||
      null;
    if (operationId) {
      const opResult = await pollDropeaOperation(operationId);
      if (opResult && opResult.status === 'completed' && opResult.dropeaOrderId != null) {
        return {
          dropeaOrderId: opResult.dropeaOrderId,
          dropeaRes: {
            status: 200,
            data: { success: true, data: (opResult.result && opResult.result.data) || opResult.result || { id: opResult.dropeaOrderId } }
          },
          asyncOperation: opResult
        };
      }
      return { dropeaOrderId: null, dropeaRes, asyncOperation: opResult };
    }
  }

  return { dropeaOrderId: null, dropeaRes, asyncOperation: null };
}

function getDropeaOrderDetails(dropeaOrderId, { includeReliability = true } = {}) {
  return new Promise((resolve) => {
    const token = getDropeaToken();
    const qs = includeReliability ? '?include=reliability' : '';
    const req = https.request({
      hostname: 'es.public-api.dropea.com',
      path: `/dropshipper/orders/${encodeURIComponent(String(dropeaOrderId))}${qs}`,
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json'
      },
      timeout: 12000
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(d);
          if (res.statusCode >= 200 && res.statusCode < 300 && parsed && parsed.success && parsed.data) {
            const order = parsed.data;
            resolve({
              ok: true,
              status: res.statusCode,
              data: order,
              reliability: order.customer_reliability || null,
              estimated_profit: order.estimated_profit != null ? Number(order.estimated_profit) : null,
              expenses_breakdown: order.expenses_breakdown || null
            });
          } else {
            resolve({ ok: false, status: res.statusCode, raw: parsed });
          }
        } catch (e) {
          resolve({ ok: false, status: res.statusCode, raw: d });
        }
      });
    });
    req.on('error', (err) => resolve({ ok: false, status: 0, raw: err.message }));
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, status: 504, raw: 'TIMEOUT' }); });
    req.end();
  });
}

function confirmDropeaOrder(dropeaOrderId, orderNumber) {
  return new Promise((resolve) => {
    const token = getDropeaToken();
    const idemKey = 'order-confirm-' + String(orderNumber || dropeaOrderId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 200);
    const req = https.request({
      hostname: 'es.public-api.dropea.com',
      path: `/dropshipper/orders/${dropeaOrderId}/confirm`,
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'Idempotency-Key': idemKey
      },
      timeout: 15000
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(d) }); }
        catch (e) { resolve({ status: res.statusCode, raw: d }); }
      });
    });
    req.on('error', (err) => resolve({ error: err.message }));
    req.on('timeout', () => { req.destroy(); resolve({ error: 'TIMEOUT' }); });
    req.end();
  });
}

function parseInsufficientBalanceMessage(msg) {
  const s = String(msg || '');
  const availMatch = s.match(/Available:\s*([0-9]+(?:[.,][0-9]+)?)/i);
  const reqMatch = s.match(/Requested:\s*([0-9]+(?:[.,][0-9]+)?)/i);
  const available = availMatch ? parseFloat(availMatch[1].replace(',', '.')) : null;
  const requested = reqMatch ? parseFloat(reqMatch[1].replace(',', '.')) : null;
  const shortfall = (requested != null && available != null)
    ? Math.max(0, parseFloat((requested - available).toFixed(2)))
    : requested;
  return { available, requested, shortfall };
}

function computeDropeaCostFromBreakdown(expenses, paymentMethod) {
  if (!expenses || typeof expenses !== 'object') return null;
  const prod = Number(expenses.product_price || 0);
  const taxSup = Number(expenses.tax_rate_supplier != null ? expenses.tax_rate_supplier : 21);
  const fulf = Number(expenses.fulfillment_outbound_price || 0);
  const ship = Number(expenses.shipping_outbound_price || 0);
  const codComm = paymentMethod === 'COD' ? Number(expenses.cod_commission || 0) : 0;
  const taxDrop = Number(expenses.tax_rate_dropea != null ? expenses.tax_rate_dropea : 18);
  const prodTotal = prod * (1 + taxSup / 100);
  const servTotal = (fulf + ship + codComm) * (1 + taxDrop / 100);
  const totalCost = parseFloat((prodTotal + servTotal).toFixed(2));
  return {
    totalDeliveredCost: totalCost,
    walletRequiredOnConfirm: paymentMethod === 'COD' ? 0 : totalCost
  };
}

async function syncWalletTrackerFromDropea({ available = null, deductConfirmedCost = 0 } = {}) {
  try {
    const [row] = await sql`SELECT value FROM site_settings WHERE key = 'dropea_wallet_tracker'`;
    const prev = (row && row.value && typeof row.value === 'object') ? row.value : {};
    let nextBalance = Number(prev.estimated_balance || 0);
    let source = prev.source || 'manual';

    if (available != null && Number.isFinite(available)) {
      nextBalance = parseFloat(available.toFixed(2));
      source = 'dropea_api_reported';
    } else if (deductConfirmedCost > 0) {
      nextBalance = Math.max(0, parseFloat((nextBalance - deductConfirmedCost).toFixed(2)));
    }

    const nextVal = {
      estimated_balance: nextBalance,
      total_withdrawn: Number(prev.total_withdrawn || 0),
      last_topup_eur: Number(prev.last_topup_eur || 0),
      source,
      updated_at: new Date().toISOString()
    };
    await sql`
      INSERT INTO site_settings (key, value, updated_at)
      VALUES ('dropea_wallet_tracker', ${JSON.stringify(nextVal)}::jsonb, now())
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()
    `;
  } catch (e) {
    console.error('Wallet tracker sync error (non-fatal):', e.message);
  }
}

// Dispatches an already-persisted order to Dropea and updates its row with the result.
// Paid card orders are auto-confirmed in Dropea; COD orders stay PENDING_CONFIRMATION
// for manual WhatsApp/phone verification first (unless forceConfirm === true).
async function dispatchOrderToDropea(orderNumber, { forceConfirm = false } = {}) {
  const [order] = await sql`SELECT * FROM orders WHERE order_number = ${orderNumber}`;
  if (!order) throw new Error(`Order ${orderNumber} not found`);

  const splitBump = !!(order.cross_sell_data && order.cross_sell_data.hasBump && !order.cross_sell_data.sameSupplier && Array.isArray(order.cart_items) && order.cart_items.length === 2);
  const itemsForMain = splitBump ? [order.cart_items[0]] : order.cart_items;
  const orderForMain = splitBump ? { ...order, total_amount: order.cart_items[0].price } : order;
  const lineItems = await resolveDropeaLineItems(itemsForMain, orderForMain);
  const { dropeaOrderId, dropeaRes, asyncOperation } = await sendAndResolveDropeaOrder(orderForMain, lineItems);

  const createdData = (dropeaRes && dropeaRes.data && dropeaRes.data.data) || null;
  const expenses = (createdData && createdData.expenses_breakdown) || null;
  const estProfit = (createdData && createdData.estimated_profit != null) ? Number(createdData.estimated_profit) : null;
  const costInfo = computeDropeaCostFromBreakdown(expenses, order.payment_method);
  const requiredOnConfirm = costInfo ? costInfo.walletRequiredOnConfirm : null;

  let dropeaStatus = 'SYNC_PENDING';
  let confirmResponse = null;
  let insufficientBalance = false;
  let walletFailureMessage = null;
  let walletParsed = { available: null, requested: requiredOnConfirm, shortfall: requiredOnConfirm };

  if (dropeaOrderId != null) {
    const expJson = expenses ? JSON.stringify(expenses) : null;
    if (order.payment_method !== 'COD' || forceConfirm) {
      confirmResponse = await confirmDropeaOrder(dropeaOrderId, orderNumber);
      const confirmedOk = confirmResponse &&
        confirmResponse.status >= 200 && confirmResponse.status < 300 &&
        confirmResponse.data && confirmResponse.data.success;
      const failureCode = confirmResponse && confirmResponse.data && confirmResponse.data.failure && confirmResponse.data.failure.code;

      if (confirmedOk) {
        dropeaStatus = 'SYNCED_AND_CONFIRMED';
        await sql`
          UPDATE orders
          SET dropea_order_id = ${String(dropeaOrderId)},
              shipping_status = 'CONFIRMED',
              estimated_profit = COALESCE(${estProfit}, estimated_profit),
              dropea_cost_required = COALESCE(${requiredOnConfirm}, dropea_cost_required),
              dropea_expenses = COALESCE(${expJson}::jsonb, dropea_expenses),
              updated_at = now()
          WHERE order_number = ${orderNumber}
        `;
        if (order.payment_method !== 'COD' && requiredOnConfirm > 0) {
          await syncWalletTrackerFromDropea({ deductConfirmedCost: requiredOnConfirm });
        }
      } else if (failureCode === 'INSUFFICIENT_BALANCE') {
        insufficientBalance = true;
        walletFailureMessage = (confirmResponse.data.failure && confirmResponse.data.failure.message) || 'Insufficient balance in wallet';
        walletParsed = parseInsufficientBalanceMessage(walletFailureMessage);
        const exactRequired = walletParsed.requested != null ? walletParsed.requested : requiredOnConfirm;
        dropeaStatus = 'WALLET_INSUFFICIENT';
        await sql`
          UPDATE orders
          SET dropea_order_id = ${String(dropeaOrderId)},
              shipping_status = 'WALLET_INSUFFICIENT',
              estimated_profit = COALESCE(${estProfit}, estimated_profit),
              dropea_cost_required = COALESCE(${exactRequired}, dropea_cost_required),
              dropea_expenses = COALESCE(${expJson}::jsonb, dropea_expenses),
              updated_at = now()
          WHERE order_number = ${orderNumber}
        `;
        if (walletParsed.available != null) {
          await syncWalletTrackerFromDropea({ available: walletParsed.available });
        }
      } else {
        dropeaStatus = 'SYNCED_PENDING_CONFIRMATION';
        await sql`
          UPDATE orders
          SET dropea_order_id = ${String(dropeaOrderId)},
              shipping_status = 'PENDING_CONFIRMATION',
              estimated_profit = COALESCE(${estProfit}, estimated_profit),
              dropea_cost_required = COALESCE(${requiredOnConfirm}, dropea_cost_required),
              dropea_expenses = COALESCE(${expJson}::jsonb, dropea_expenses),
              updated_at = now()
          WHERE order_number = ${orderNumber}
        `;
      }
    } else {
      dropeaStatus = 'SYNCED_PENDING_CONFIRMATION';
      await sql`
        UPDATE orders
        SET dropea_order_id = ${String(dropeaOrderId)},
            shipping_status = 'PENDING_CONFIRMATION',
            estimated_profit = COALESCE(${estProfit}, estimated_profit),
            dropea_cost_required = COALESCE(${requiredOnConfirm}, dropea_cost_required),
            dropea_expenses = COALESCE(${expJson}::jsonb, dropea_expenses),
            updated_at = now()
        WHERE order_number = ${orderNumber}
      `;
    }
  }

  return {
    dropeaOrderId,
    dropeaStatus,
    insufficientBalance,
    walletFailureMessage,
    walletAvailable: walletParsed.available,
    walletRequested: walletParsed.requested != null ? walletParsed.requested : requiredOnConfirm,
    walletShortfall: walletParsed.shortfall != null ? walletParsed.shortfall : requiredOnConfirm,
    dropeaResponse: (dropeaRes && (dropeaRes.data || dropeaRes.error)) || null,
    asyncOperation,
    confirmResponse
  };
}

// Cancels an order both at Dropea (if it was ever dispatched there) and in our own DB.
async function cancelDropeaOrder(orderNumber) {
  const [order] = await sql`SELECT * FROM orders WHERE order_number = ${orderNumber}`;
  if (!order) throw new Error(`Order ${orderNumber} not found`);

  let dropeaCancelResult = null;
  if (order.dropea_order_id) {
    const idemKey = 'order-cancel-' + String(orderNumber).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 200);
    dropeaCancelResult = await new Promise((resolve) => {
      const token = getDropeaToken();
      const req = https.request({
        hostname: 'es.public-api.dropea.com',
        path: `/dropshipper/orders/${order.dropea_order_id}/cancel`,
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey
        },
        timeout: 15000
      }, (res) => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', () => {
          try { resolve({ status: res.statusCode, data: JSON.parse(d) }); }
          catch (e) { resolve({ status: res.statusCode, raw: d }); }
        });
      });
      req.on('error', (err) => resolve({ error: err.message }));
      req.on('timeout', () => { req.destroy(); resolve({ error: 'TIMEOUT' }); });
      req.end();
    });
  }

  await sql`
    UPDATE orders SET shipping_status = 'CANCELLED', updated_at = now()
    WHERE order_number = ${orderNumber}
  `;

  return dropeaCancelResult;
}

// Reads current stock per linked Dropea product. Dropea has no stock-change webhook, so
// this is polled (see the check_stock_alerts cron action in api/admin-actions.js) instead
// of pushed — the only way to catch a silent stock-out before a customer orders it.
function getShopStockLevels() {
  return new Promise((resolve) => {
    const token = getDropeaToken();
    const req = https.request({
      hostname: 'es.public-api.dropea.com',
      path: `/dropshipper/shops/${DROPEA_STORE_ID}/products`,
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' },
      timeout: 8000
    }, (res) => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(d);
          resolve((parsed && parsed.data && parsed.data.items) || []);
        } catch (e) { resolve([]); }
      });
    });
    req.on('error', () => resolve([]));
    req.on('timeout', () => { req.destroy(); resolve([]); });
    req.end();
  });
}

module.exports = {
  resolveDropeaLineItems,
  allocateDropeaLinePrices,
  resolveCarrierService,
  generateOrderNumber,
  sendOrderToDropeaPublicApi,
  getDropeaOperation,
  pollDropeaOperation,
  sendAndResolveDropeaOrder,
  getDropeaOrderDetails,
  confirmDropeaOrder,
  parseInsufficientBalanceMessage,
  computeDropeaCostFromBreakdown,
  syncWalletTrackerFromDropea,
  dispatchOrderToDropea,
  cancelDropeaOrder,
  getShopStockLevels
};
