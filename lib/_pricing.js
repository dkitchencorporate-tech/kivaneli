// Shared, server-authoritative pricing logic. Nothing about a cart's total is ever trusted
// from the client — every order-creating endpoint (COD, Stripe session) recomputes the real
// total here from the products table before persisting or charging anything. Previously
// api/dropea-order.js and api/create-checkout-session.js both took body.total_amount as-is,
// which meant anyone could POST any price they wanted for a real product.

const { sql } = require('./_db');

const CARD_LANDING_DISCOUNT_EUR = 2.00;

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

async function validateCoupon(code, subtotal) {
  if (!code) return { valid: false, discount: 0, appliedCode: null };

  const [coupon] = await sql`
    SELECT code, discount_type, discount_value, min_order_amount, is_active, max_uses, uses_count, expires_at
    FROM discount_coupons WHERE code = ${String(code).trim().toUpperCase()}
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
    if (cartItems.length !== 1) {
      throw new Error('Cada promoción se tramita en un pedido independiente (un solo producto por pedido).');
    }
    const item = cartItems[0];
    const landing = COD_LANDING_CATALOG[item.id];
    const quantity = parseInt(item.quantity, 10);
    if (![1, 2, 3].includes(quantity)) {
      throw new Error('Cantidad no válida (elige 1, 2 o 3 unidades).');
    }
    const baseLineTotal = landing.tiers[quantity];
    const cardDiscount = paymentMethod === 'CARD' ? CARD_LANDING_DISCOUNT_EUR : 0;
    const afterCardTotal = Math.max(0.50, parseFloat((baseLineTotal - cardDiscount).toFixed(2)));
    const unitPrice = parseFloat((afterCardTotal / quantity).toFixed(2));
    const resolvedItems = [{
      id: landing.slug,
      quantity,
      unit_price: unitPrice,
      price: afterCardTotal,
      isImpulse: false,
      isCodLanding: true,
      dropeaProductId: landing.dropea_product_id,
      dropeaVariantId: landing.dropea_variant_id,
      displayName: landing.name
    }];
    const { discount, appliedCode } = await validateCoupon(couponCode, afterCardTotal);
    const total = Math.max(0, parseFloat((afterCardTotal - discount).toFixed(2)));
    return {
      subtotal: baseLineTotal,
      cardDiscount,
      discount,
      total,
      appliedCoupon: appliedCode,
      items: resolvedItems,
      isCodLanding: true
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

module.exports = { CARD_LANDING_DISCOUNT_EUR, COD_LANDING_CATALOG, validateCoupon, computeAuthoritativeOrder };
