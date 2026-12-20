// Shared, server-authoritative pricing logic. Nothing about a cart's total is ever trusted
// from the client — every order-creating endpoint (COD, Stripe session) recomputes the real
// total here from the products table before persisting or charging anything. Previously
// api/dropea-order.js and api/create-checkout-session.js both took body.total_amount as-is,
// which meant anyone could POST any price they wanted for a real product.

const { sql } = require('./_db');

const CARD_LANDING_DISCOUNT_EUR = 2.00;
const BUMP_DISCOUNT_RATE = 0.20;

const CROSS_SELL_PAIRS = {
  'cepillo-vapor-mascotas': ['bolsas-vacio-pack-2', 'perchas-ventosa-pack-2'],
  'bolsas-vacio-pack-2': ['perchas-ventosa-pack-2', 'cepillo-vapor-mascotas'],
  'perchas-ventosa-pack-2': ['bolsas-vacio-pack-2', 'cepillo-vapor-mascotas'],
  'espejo-led-recargable': ['organizador-maquillaje-2-cajones', 'limpiador-facial-poros-recargable'],
  'organizador-maquillaje-2-cajones': ['espejo-led-recargable', 'limpiador-facial-poros-recargable'],
  'limpiador-facial-poros-recargable': ['organizador-maquillaje-2-cajones', 'espejo-led-recargable']
};

// Authoritative server-side catalog for direct single-product COD landings (/bolsas, /cepillo, /perchas).
// All 3 share Dropea supplier owner_id=36, verified PUBLIC & linked to shop 18516.
// Card payment incentive (-2,00 EUR) is applied strictly server-side when paymentMethod === 'CARD'.
const COD_LANDING_CATALOG = {
  'bolsas-vacio-pack-2': {
    slug: 'bolsas-vacio-pack-2',
    name: 'Pack de 2 Bolsas de Almacenamiento al Vacío sin Bomba',
    dropea_product_id: 45016,
    dropea_variant_id: 46794,
    owner_id: 36,
    tiers: { 1: 29.99, 2: 44.99, 3: 54.99 }
  },
  'cepillo-vapor-mascotas': {
    slug: 'cepillo-vapor-mascotas',
    name: 'Cepillo de Vapor para Mascotas (Blanco)',
    dropea_product_id: 13922,
    dropea_variant_id: 14440,
    owner_id: 36,
    tiers: { 1: 24.99, 2: 37.49, 3: 44.99 }
  },
  'perchas-ventosa-pack-2': {
    slug: 'perchas-ventosa-pack-2',
    name: 'Pack de 2 Perchas Dobles de Ventosa Extrafuerte Sin Taladro',
    dropea_product_id: 43731,
    dropea_variant_id: 44328,
    owner_id: 36,
    tiers: { 1: 29.99, 2: 44.99, 3: 54.99 }
  },
  'espejo-led-recargable': {
    slug: 'espejo-led-recargable',
    name: 'Espejo LED Recargable USB-C (3 Tonos de Luz)',
    dropea_product_id: 32057,
    dropea_variant_id: 32057,
    owner_id: 11,
    tiers: { 1: 29.99, 2: 44.99, 3: 54.99 }
  },
  'organizador-maquillaje-2-cajones': {
    slug: 'organizador-maquillaje-2-cajones',
    name: 'Organizador de Maquillaje Acrílico 2 Cajones',
    dropea_product_id: 8865,
    dropea_variant_id: 8865,
    owner_id: 38,
    tiers: { 1: 34.99, 2: 54.99, 3: 69.99 }
  },
  'limpiador-facial-poros-recargable': {
    slug: 'limpiador-facial-poros-recargable',
    name: 'Limpiador Facial de Poros Recargable USB',
    dropea_product_id: 31508,
    dropea_variant_id: 31508,
    owner_id: 1876,
    tiers: { 1: 29.99, 2: 44.99, 3: 54.99 }
  }
};

async function validateCoupon(code, subtotal, options = {}) {
  if (!code) return { valid: false, discount: 0, appliedCode: null };

  const upperCode = String(code).trim().toUpperCase();

  // CLUB10: 10% discount exclusively for repeat purchase within 7 days of prior order
  if (upperCode === 'CLUB10') {
    const email = String(options.customerEmail || '').trim().toLowerCase();
    const phone = String(options.customerPhone || '').trim();
    if (!email && !phone) return { valid: false, discount: 0, appliedCode: null };
    const [prior] = await sql`
      SELECT created_at FROM orders
      WHERE shipping_status <> 'CANCELLED'
        AND (
          (${email} <> '' AND LOWER(customer_email) = ${email})
          OR (${phone} <> '' AND customer_phone = ${phone})
        )
        AND created_at >= now() - interval '7 days'
      ORDER BY created_at DESC LIMIT 1
    `;
    if (!prior) return { valid: false, discount: 0, appliedCode: null };
    return { valid: true, discount: parseFloat((subtotal * 0.10).toFixed(2)), appliedCode: 'CLUB10' };
  }

  const [coupon] = await sql`
    SELECT code, discount_type, discount_value, min_order_amount, is_active, max_uses, uses_count, expires_at
    FROM discount_coupons WHERE code = ${upperCode}
  `;

  if (!coupon || !coupon.is_active) return { valid: false, discount: 0, appliedCode: null };
  if (coupon.expires_at && new Date(coupon.expires_at) < new Date()) return { valid: false, discount: 0, appliedCode: null };
  if (coupon.uses_count >= coupon.max_uses) return { valid: false, discount: 0, appliedCode: null };
  if (subtotal < parseFloat(coupon.min_order_amount || 0)) return { valid: false, discount: 0, appliedCode: null };

  const discount = coupon.discount_type === 'PERCENTAGE'
    ? subtotal * (parseFloat(coupon.discount_value) / 100)
    : parseFloat(coupon.discount_value);

  return { valid: true, discount: parseFloat(discount.toFixed(2)), appliedCode: coupon.code };
}

// cartItems: [{ id: slug, quantity, isImpulse }] — price is intentionally NOT read from the
// client. Returns the real subtotal/discount/total plus a normalized items array (with the
// real unit price attached) for resolveDropeaLineItems to use downstream.
async function computeAuthoritativeOrder(cartItems, couponCode, options = {}) {
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    throw new Error('El carrito está vacío o es inválido');
  }
  if (cartItems.length > 20) {
    throw new Error('Carrito con demasiadas líneas');
  }

  const paymentMethod = String((options && options.paymentMethod) || 'COD').toUpperCase();
  const hasLandingItem = cartItems.some(i => i && COD_LANDING_CATALOG[i.id]);
  if (hasLandingItem) {
    if (cartItems.length > 2) {
      throw new Error('Solo se admite un producto principal y su complemento autorizado por pedido.');
    }
    const item = cartItems[0];
    const landing = COD_LANDING_CATALOG[item.id];
    if (!landing) {
      throw new Error('Producto principal no válido.');
    }
    const quantity = parseInt(item.quantity, 10);
    if (![1, 2, 3].includes(quantity)) {
      throw new Error('Cantidad no válida (elige 1, 2 o 3 unidades).');
    }

    const baseLineTotal = landing.tiers[quantity];
    let bumpLanding = null;
    let bumpPrice = 0;
    let bumpDiscount = 0;

    if (cartItems.length === 2) {
      const bumpReq = cartItems[1];
      const allowedPairs = CROSS_SELL_PAIRS[landing.slug] || [];
      if (!bumpReq || !bumpReq.id || !allowedPairs.includes(bumpReq.id)) {
        throw new Error('Complemento no permitido para este producto.');
      }
      bumpLanding = COD_LANDING_CATALOG[bumpReq.id];
      const bumpBaseCod = bumpLanding.tiers[1];
      bumpPrice = parseFloat((bumpBaseCod * (1 - BUMP_DISCOUNT_RATE)).toFixed(2));
      bumpDiscount = parseFloat((bumpBaseCod - bumpPrice).toFixed(2));
    }

    const combinedBase = parseFloat((baseLineTotal + bumpPrice).toFixed(2));
    const cardDiscount = paymentMethod === 'CARD' ? CARD_LANDING_DISCOUNT_EUR : 0;
    const afterCardTotal = Math.max(0.50, parseFloat((combinedBase - cardDiscount).toFixed(2)));
    const mainTargetTotal = Math.max(0.50, parseFloat((afterCardTotal - bumpPrice).toFixed(2)));
    const unitPrice = parseFloat((mainTargetTotal / quantity).toFixed(2));

    const resolvedItems = [{
      id: landing.slug,
      quantity,
      unit_price: unitPrice,
      price: mainTargetTotal,
      isImpulse: false,
      isCodLanding: true,
      dropeaProductId: landing.dropea_product_id,
      dropeaVariantId: landing.dropea_variant_id,
      ownerId: landing.owner_id,
      displayName: landing.name
    }];

    if (bumpLanding) {
      resolvedItems.push({
        id: bumpLanding.slug,
        quantity: 1,
        unit_price: bumpPrice,
        price: bumpPrice,
        isImpulse: true,
        isBump: true,
        isCodLanding: true,
        dropeaProductId: bumpLanding.dropea_product_id,
        dropeaVariantId: bumpLanding.dropea_variant_id,
        ownerId: bumpLanding.owner_id,
        displayName: bumpLanding.name
      });
    }

    const { discount, appliedCode } = await validateCoupon(couponCode, afterCardTotal, options);
    const total = Math.max(0, parseFloat((afterCardTotal - discount).toFixed(2)));
    const crossSell = bumpLanding ? {
      hasBump: true,
      mainSlug: landing.slug,
      bumpSlug: bumpLanding.slug,
      bumpName: bumpLanding.name,
      bumpBaseCod: bumpLanding.tiers[1],
      bumpPrice,
      bumpDiscount,
      sameSupplier: landing.owner_id === bumpLanding.owner_id,
      bumpOrigin: options.bumpOrigin ? String(options.bumpOrigin).slice(0, 80) : null
    } : {
      hasBump: false,
      mainSlug: landing.slug,
      bumpOrigin: options.bumpOrigin ? String(options.bumpOrigin).slice(0, 80) : null
    };

    return {
      subtotal: combinedBase,
      cardDiscount,
      discount,
      total,
      appliedCoupon: appliedCode,
      items: resolvedItems,
      isCodLanding: true,
      crossSell
    };
  }

  let subtotal = 0;
  const resolvedItems = [];

  for (const item of cartItems) {
    const quantity = Math.min(50, Math.max(1, parseInt(item.quantity) || 1));
    const [product] = await sql`
      SELECT slug, price, impulse_price FROM products WHERE slug = ${item.id} AND is_active = true AND in_stock = true
    `;
    if (!product) throw new Error(`Producto no disponible o agotado: ${item.id}`);

    const unitPrice = item.isImpulse && product.impulse_price != null
      ? parseFloat(product.impulse_price)
      : parseFloat(product.price);

    const lineTotal = parseFloat((unitPrice * quantity).toFixed(2));
    subtotal += lineTotal;
    resolvedItems.push({ id: product.slug, quantity, unit_price: unitPrice, price: lineTotal, isImpulse: !!item.isImpulse });
  }

  subtotal = parseFloat(subtotal.toFixed(2));
  const { discount, appliedCode } = await validateCoupon(couponCode, subtotal);
  const total = Math.max(0, parseFloat((subtotal - discount).toFixed(2)));

  return { subtotal, discount, total, appliedCoupon: appliedCode, items: resolvedItems };
}

module.exports = { CARD_LANDING_DISCOUNT_EUR, BUMP_DISCOUNT_RATE, CROSS_SELL_PAIRS, COD_LANDING_CATALOG, validateCoupon, computeAuthoritativeOrder };
