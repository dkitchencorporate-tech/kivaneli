// Shared mobile-first COD + secondary Card (-2 EUR) landing engine for /bolsas, /cepillo, and /perchas.
// Handles upsell tiers, COD primary preselected + Card secondary (-2 EUR server-side incentive),
// Spanish phone & postal-code validation (Península + Baleares; blocks Canarias/Ceuta/Melilla),
// province auto-fill, UTM persistence, pixel discipline (COD => Lead/PedidoCOD; Card => Purchase),
// sticky mobile CTA, and resilient POST /api/dropea-order + POST /api/create-checkout-session.

(function () {
  const PROVINCES_BY_PREFIX = {
    '01': 'Álava', '02': 'Albacete', '03': 'Alicante', '04': 'Almería', '05': 'Ávila',
    '06': 'Badajoz', '07': 'Islas Baleares', '08': 'Barcelona', '09': 'Burgos', '10': 'Cáceres',
    '11': 'Cádiz', '12': 'Castellón', '13': 'Ciudad Real', '14': 'Córdoba', '15': 'A Coruña',
    '16': 'Cuenca', '17': 'Girona', '18': 'Granada', '19': 'Guadalajara', '20': 'Guipúzcoa',
    '21': 'Huelva', '22': 'Huesca', '23': 'Jaén', '24': 'León', '25': 'Lleida',
    '26': 'La Rioja', '27': 'Lugo', '28': 'Madrid', '29': 'Málaga', '30': 'Murcia',
    '31': 'Navarra', '32': 'Ourense', '33': 'Asturias', '34': 'Palencia', '36': 'Pontevedra',
    '37': 'Salamanca', '39': 'Cantabria', '40': 'Segovia', '41': 'Sevilla', '42': 'Soria',
    '43': 'Tarragona', '44': 'Teruel', '45': 'Toledo', '46': 'Valencia', '47': 'Valladolid',
    '48': 'Vizcaya', '49': 'Zamora', '50': 'Zaragoza'
  };

  const EXCLUDED_PREFIXES = new Set(['35', '38', '51', '52']);
  const UTM_STORAGE_KEY = 'kivaneli_cod_utm_v1';
  const WHATSAPP_NUMBER = '34623550119';
  const CARD_DISCOUNT_EUR = 2.00;
  const BUMP_DISCOUNT_RATE = 0.20;

  const CROSS_SELL_CATALOG = {
    'bolsas-vacio-pack-2': {
      slug: 'bolsas-vacio-pack-2',
      route: '/bolsas',
      name: 'Bolsas al Vacío (Pack 2)',
      benefit6: 'Ahorra espacio en armarios sin bomba',
      codPrice: 29.99,
      sameSupplier36: true,
      img: '/assets/images/cod/bolsas/imagen-2-doble-espacio.webp',
      pairs: ['perchas-ventosa-pack-2', 'cepillo-vapor-mascotas']
    },
    'perchas-ventosa-pack-2': {
      slug: 'perchas-ventosa-pack-2',
      route: '/perchas',
      name: 'Perchas Ventosa (Pack 2)',
      benefit6: 'Soporta 5 kg sin hacer taladros',
      codPrice: 29.99,
      sameSupplier36: true,
      img: '/assets/images/cod/perchas/imagen-1-sin-taladro.webp',
      pairs: ['bolsas-vacio-pack-2', 'cepillo-vapor-mascotas']
    },
    'cepillo-vapor-mascotas': {
      slug: 'cepillo-vapor-mascotas',
      route: '/cepillo',
      name: 'Cepillo Vapor Mascotas',
      benefit6: 'Retira pelo suelto con vapor suave',
      codPrice: 24.99,
      sameSupplier36: true,
      img: '/assets/images/cod/cepillo/imagen-1-adios-pelos.webp',
      pairs: ['bolsas-vacio-pack-2', 'perchas-ventosa-pack-2']
    },
    'espejo-led-recargable': {
      slug: 'espejo-led-recargable',
      route: '/espejo',
      name: 'Espejo LED Recargable',
      benefit6: 'Luz natural regulable en tres tonos',
      codPrice: 29.99,
      sameSupplier36: false,
      img: '/assets/images/cod/espejo/imagen-0-portada-comercial.webp',
      pairs: ['organizador-maquillaje-2-cajones', 'limpiador-facial-poros-recargable']
    },
    'organizador-maquillaje-2-cajones': {
      slug: 'organizador-maquillaje-2-cajones',
      route: '/organizador',
      name: 'Organizador 2 Cajones',
      benefit6: 'Ordena tu tocador en un instante',
      codPrice: 34.99,
      sameSupplier36: false,
      img: '/assets/images/cod/organizador/imagen-0-portada-comercial.webp',
      pairs: ['espejo-led-recargable', 'limpiador-facial-poros-recargable']
    },
    'limpiador-facial-poros-recargable': {
      slug: 'limpiador-facial-poros-recargable',
      route: '/limpiador',
      name: 'Limpiador Facial USB',
      benefit6: 'Rutina facial cómoda y suave diaria',
      codPrice: 29.99,
      sameSupplier36: false,
      img: '/assets/images/cod/limpiador/imagen-0-portada-comercial.webp',
      pairs: ['organizador-maquillaje-2-cajones', 'espejo-led-recargable']
    }
  };

  function formatEur(val) {
    return Number(val || 0).toFixed(2).replace('.', ',') + ' €';
  }

  function captureAndGetUtm() {
    let saved = {};
    try {
      saved = JSON.parse(sessionStorage.getItem(UTM_STORAGE_KEY) || '{}') || {};
    } catch (_) {
      saved = {};
    }

    const params = new URLSearchParams(window.location.search);
    const map = [
      ['utm_source', 'source'],
      ['utm_medium', 'medium'],
      ['utm_campaign', 'campaign'],
      ['utm_content', 'content'],
      ['utm_term', 'term']
    ];
    let changed = false;
    for (const [qsKey, key] of map) {
      const val = params.get(qsKey);
      if (val && val.trim()) {
        saved[key] = val.trim().slice(0, 120);
        changed = true;
      }
    }
    if (changed) {
      try { sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(saved)); } catch (_) {}
    }
    return Object.keys(saved).length ? saved : null;
  }

  function normalizeSpanishPhone(raw) {
    const digits = String(raw || '').replace(/\D+/g, '');
    let clean = digits;
    if (clean.startsWith('0034')) clean = clean.slice(4);
    else if (clean.startsWith('34') && clean.length === 11) clean = clean.slice(2);
    if (/^[67]\d{8}$/.test(clean)) return '+34' + clean;
    return null;
  }

  function validateZipStatus(zipRaw) {
    const zip = String(zipRaw || '').replace(/\s+/g, '').trim();
    if (!zip) return { state: 'empty', zip };
    if (!/^\d{5}$/.test(zip)) {
      return { state: 'incomplete', zip, message: 'Introduce un código postal de 5 dígitos.' };
    }
    const prefix = zip.slice(0, 2);
    if (EXCLUDED_PREFIXES.has(prefix)) {
      return {
        state: 'blocked',
        zip,
        message: 'Lo sentimos, de momento no realizamos envíos a Canarias, Ceuta ni Melilla (solo Península y Baleares).'
      };
    }
    const province = PROVINCES_BY_PREFIX[prefix];
    if (!province) {
      return { state: 'invalid', zip, message: 'El código postal no corresponde a una provincia española válida.' };
    }
    if (prefix === '07') {
      return {
        state: 'baleares',
        zip,
        province,
        message: 'Envío a Baleares disponible (plazo habitual 48–72h laborables con GLS, envío incluido).'
      };
    }
    return { state: 'ok', zip, province };
  }

  window.initCodLanding = function initCodLanding(config) {
    const utm = captureAndGetUtm();
    const DRAFT_KEY = 'kivaneli_landing_draft_' + config.slug;
    const crossSellOrigin = new URLSearchParams(window.location.search).get('cross_sell_origen') || null;
    const currentCatalogEntry = CROSS_SELL_CATALOG[config.slug] || null;
    const pairSlugs = currentCatalogEntry ? currentCatalogEntry.pairs : [];
    const primaryBumpItem = pairSlugs.length ? CROSS_SELL_CATALOG[pairSlugs[0]] : null;
    const bumpUnitPrice = primaryBumpItem ? parseFloat((primaryBumpItem.codPrice * (1 - BUMP_DISCOUNT_RATE)).toFixed(2)) : 0;

    let selectedQty = config.defaultQty || 1;
    let selectedPayment = 'COD'; // Primary & preselected by default
    let selectedBump = false; // ALWAYS unchecked by default, never preselected
    let cardCheckoutEnabled = true;
    let isSubmitting = false;

    // 1. Mount "Completa tu pedido" cross-sell block below quantity selector (2 fixed pairs)
    (function mountCrossSellBlock() {
      const lastTier = document.querySelector('[data-tier-qty="3"]');
      const tierContainer = lastTier ? lastTier.parentElement : null;
      if (!tierContainer || !pairSlugs.length || document.getElementById('kivCrossSellBlock')) return;
      const cardsHtml = pairSlugs.map((slug, idx) => {
        const p = CROSS_SELL_CATALOG[slug];
        if (!p) return '';
        const cardP = Math.max(0.50, parseFloat((p.codPrice - CARD_DISCOUNT_EUR).toFixed(2)));
        const tag = idx === 0 ? 'Misma categoría' : 'Complementario';
        const href = `${p.route}?utm_source=cross_sell&utm_medium=landing&utm_campaign=cross_sell_origen&cross_sell_origen=${encodeURIComponent(config.slug)}`;
        return `
          <div class="rounded-2xl border border-slate-200 bg-white p-3 flex items-center gap-3 shadow-sm">
            <img src="${p.img}" alt="${p.name}" loading="lazy" class="w-16 h-16 rounded-xl object-cover shrink-0 border border-slate-100">
            <div class="min-w-0 flex-1">
              <span class="inline-block text-[10px] font-bold uppercase tracking-wider text-[#B86B60]">${tag}</span>
              <div class="text-xs font-extrabold text-slate-900 truncate">${p.name}</div>
              <div class="text-[11px] text-slate-500 leading-snug">${p.benefit6}</div>
              <div class="mt-1.5 flex items-center justify-between gap-2 flex-wrap">
                <div class="text-[11px] font-bold text-slate-900">${formatEur(p.codPrice)} COD <span class="text-emerald-700 font-semibold">· ${formatEur(cardP)} tarj.</span></div>
                <a href="${href}" class="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-900 text-white hover:bg-[#B86B60] transition shrink-0">Ver oferta</a>
              </div>
            </div>
          </div>
        `;
      }).join('');
      const block = document.createElement('div');
      block.id = 'kivCrossSellBlock';
      block.className = 'mt-5 space-y-2.5 scroll-mt-24';
      block.style.scrollMarginTop = '88px';
      block.innerHTML = `
        <div class="text-xs font-extrabold uppercase tracking-wider text-slate-700">Completa tu pedido</div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">${cardsHtml}</div>
      `;
      tierContainer.insertAdjacentElement('afterend', block);

      const pedidoAnchor = document.getElementById('pedido-cod');
      if (pedidoAnchor) pedidoAnchor.style.scrollMarginTop = '96px';
      const footerEl = document.querySelector('footer');
      if (footerEl) footerEl.classList.add('pb-28', 'md:pb-12');
    })();

    // 2. Mount unchecked Bump Checkbox inside checkout form before total bar
    (function mountBumpCheckbox() {
      const totalTitle = document.getElementById('codTotalBarTitle');
      const totalBar = (totalTitle && totalTitle.parentElement) ? totalTitle.parentElement.parentElement : null;
      if (!totalBar || !primaryBumpItem || document.getElementById('codBumpCheckbox')) return;
      const sameShip = !!(currentCatalogEntry && currentCatalogEntry.sameSupplier36 && primaryBumpItem.sameSupplier36);
      const shipNote = sameShip
        ? 'Mismo envío con 20 % dto. sobre su precio COD.'
        : 'Viaja como segundo pedido vinculado porque sale de otro almacén (20 % dto., sin coste extra).';
      const box = document.createElement('label');
      box.setAttribute('for', 'codBumpCheckbox');
      box.className = 'block rounded-2xl border-2 border-dashed border-[#D48B80]/70 bg-[#FAF7F2] p-3.5 cursor-pointer hover:border-[#B86B60] transition select-none mb-3';
      box.innerHTML = `
        <div class="flex items-start gap-3">
          <input type="checkbox" id="codBumpCheckbox" class="mt-1 w-4 h-4 accent-[#111827] rounded shrink-0 cursor-pointer">
          <div class="min-w-0 flex-1 text-xs">
            <div class="font-extrabold text-slate-900">Añade ${primaryBumpItem.name} por ${formatEur(bumpUnitPrice)} más</div>
            <div class="text-[11px] text-slate-600 mt-0.5 leading-snug">${shipNote} (antes ${formatEur(primaryBumpItem.codPrice)} COD).</div>
            <div id="codBumpBreakdown" class="hidden mt-1.5 text-[11px] font-bold text-slate-800 bg-white/90 border border-slate-200 rounded-lg px-2.5 py-1.5"></div>
          </div>
        </div>
      `;
      totalBar.insertAdjacentElement('beforebegin', box);
      const cb = document.getElementById('codBumpCheckbox');
      if (cb) {
        cb.checked = false;
        cb.addEventListener('change', () => {
          selectedBump = !!cb.checked;
          renderSelection();
        });
      }
    })();

    const provinceSelect = document.getElementById('codProvince');
    if (provinceSelect) {
      const uniqueProvs = Object.values(PROVINCES_BY_PREFIX).sort((a, b) => a.localeCompare(b, 'es'));
      uniqueProvs.forEach((p) => {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = p;
        provinceSelect.appendChild(opt);
      });
    }

    function getTier(qty) {
      return config.tiers.find((t) => t.qty === qty) || config.tiers[0];
    }

    function getEffectiveTotal(tier, method) {
      const base = Number(tier.price || 0) + (selectedBump ? bumpUnitPrice : 0);
      return method === 'CARD' ? Math.max(0.50, parseFloat((base - CARD_DISCOUNT_EUR).toFixed(2))) : parseFloat(base.toFixed(2));
    }

    function applyCardAvailabilityUI(enabled, noteText) {
      cardCheckoutEnabled = !!enabled;
      const cardBtn = document.querySelector('[data-payment-method="CARD"]');
      const pausedNotice = document.getElementById('cardPausedNotice');
      if (cardBtn) {
        cardBtn.disabled = !cardCheckoutEnabled;
        cardBtn.classList.toggle('opacity-55', !cardCheckoutEnabled);
        cardBtn.classList.toggle('cursor-not-allowed', !cardCheckoutEnabled);
      }
      if (pausedNotice) {
        if (noteText) pausedNotice.textContent = noteText;
        pausedNotice.classList.toggle('hidden', cardCheckoutEnabled);
      }
      if (!cardCheckoutEnabled && selectedPayment === 'CARD') {
        selectedPayment = 'COD';
        renderSelection();
      }
    }

    function renderSelection() {
      const tier = getTier(selectedQty);
      const codPrice = getEffectiveTotal(tier, 'COD');
      const cardPrice = getEffectiveTotal(tier, 'CARD');
      const activeTotal = selectedPayment === 'CARD' ? cardPrice : codPrice;

      document.querySelectorAll('[data-tier-qty]').forEach((card) => {
        const q = parseInt(card.getAttribute('data-tier-qty'), 10);
        const active = q === selectedQty;
        card.setAttribute('aria-pressed', active ? 'true' : 'false');
        card.classList.toggle('tier-active', active);
        const radio = card.querySelector('.tier-radio-dot');
        if (radio) {
          radio.classList.toggle('opacity-100', active);
          radio.classList.toggle('opacity-0', !active);
          radio.style.opacity = active ? '1' : '0';
        }
      });

      document.querySelectorAll('[data-payment-method]').forEach((card) => {
        const m = card.getAttribute('data-payment-method');
        const active = m === selectedPayment;
        card.setAttribute('aria-pressed', active ? 'true' : 'false');
        card.classList.toggle('tier-active', active);
        const radio = card.querySelector('.pay-radio-dot');
        if (radio) {
          radio.classList.toggle('opacity-100', active);
          radio.classList.toggle('opacity-0', !active);
          radio.style.opacity = active ? '1' : '0';
        }
      });

      const codOptionPrice = document.getElementById('codOptionPrice');
      const cardOptionPrice = document.getElementById('cardOptionPrice');
      const totalBarTitle = document.getElementById('codTotalBarTitle');
      const summaryLabel = document.getElementById('codSelectedLabel');
      const summaryTotal = document.getElementById('codSummaryTotal');
      const submitBtnLabel = document.getElementById('codSubmitBtnLabel');
      const stickyTotal = document.getElementById('stickyBarTotal');

      if (codOptionPrice) codOptionPrice.textContent = formatEur(codPrice);
      if (cardOptionPrice) cardOptionPrice.textContent = formatEur(cardPrice);
      if (totalBarTitle) {
        totalBarTitle.textContent = selectedPayment === 'CARD'
          ? 'Total a pagar ahora con tarjeta (-2,00 € ahorro)'
          : 'Total exacto a pagar al repartidor';
      }
      if (summaryLabel) {
        const sameShip = !!(currentCatalogEntry && currentCatalogEntry.sameSupplier36 && primaryBumpItem && primaryBumpItem.sameSupplier36);
        const bumpLabel = (selectedBump && primaryBumpItem)
          ? (sameShip
              ? ` + ${primaryBumpItem.name} (20 % dto.)`
              : ` + ${primaryBumpItem.name} (2.º pedido vinculado)`)
          : '';
        summaryLabel.textContent = selectedPayment === 'CARD'
          ? `${tier.summaryLabel}${bumpLabel} · Cargo único tarjeta (-2,00 €)`
          : (selectedBump && !sameShip
              ? `Entrega 1: ${formatEur(tier.price)} + Entrega 2: ${formatEur(bumpUnitPrice)}`
              : `${tier.summaryLabel}${bumpLabel}`);
      }
      const breakdownEl = document.getElementById('codBumpBreakdown');
      if (breakdownEl) {
        const sameShip = !!(currentCatalogEntry && currentCatalogEntry.sameSupplier36 && primaryBumpItem && primaryBumpItem.sameSupplier36);
        if (selectedBump && primaryBumpItem && !sameShip) {
          breakdownEl.classList.remove('hidden');
          breakdownEl.textContent = selectedPayment === 'CARD'
            ? `Un solo cargo con tarjeta: ${formatEur(cardPrice)} (-2,00 € sobre el total).`
            : `Desglose COD por entrega: ${formatEur(tier.price)} (entrega 1) + ${formatEur(bumpUnitPrice)} (entrega 2) = ${formatEur(codPrice)} total.`;
        } else {
          breakdownEl.classList.add('hidden');
        }
      }
      if (summaryTotal) summaryTotal.textContent = formatEur(activeTotal);
      if (submitBtnLabel && !isSubmitting) {
        submitBtnLabel.innerHTML = selectedPayment === 'CARD'
          ? `PAGAR CON TARJETA (AHORRAS 2 €) · <span id="codSubmitTotal">${formatEur(activeTotal)}</span>`
          : `PEDIR CONTRA REEMBOLSO · <span id="codSubmitTotal">${formatEur(activeTotal)}</span>`;
      }
      if (stickyTotal) {
        stickyTotal.textContent = formatEur(activeTotal);
        const stickySub = stickyTotal.previousElementSibling;
        if (stickySub) {
          stickySub.textContent = selectedPayment === 'CARD' ? 'Tarjeta (-2 €) · total' : '0 € hoy · al recibir';
        }
      }
      const headerPedirCta = document.querySelector('header a[href="#pedido-cod"]');
      if (headerPedirCta) {
        headerPedirCta.textContent = 'Pedir · ' + formatEur(activeTotal);
      }
    }

    document.querySelectorAll('[data-tier-qty]').forEach((card) => {
      card.addEventListener('click', () => {
        selectedQty = parseInt(card.getAttribute('data-tier-qty'), 10) || 1;
        renderSelection();
      });
    });

    document.querySelectorAll('[data-payment-method]').forEach((card) => {
      card.addEventListener('click', () => {
        const m = card.getAttribute('data-payment-method');
        if (m === 'CARD' && !cardCheckoutEnabled) return;
        selectedPayment = m === 'CARD' ? 'CARD' : 'COD';
        clearFormError();
        renderSelection();
      });
    });

    // Gallery thumbnail switcher
    const mainImg = document.getElementById('galleryMainImg');
    document.querySelectorAll('[data-gallery-src]').forEach((thumb) => {
      thumb.addEventListener('click', () => {
        const src = thumb.getAttribute('data-gallery-src');
        const alt = thumb.getAttribute('data-gallery-alt') || config.shortName;
        if (mainImg && src) {
          mainImg.src = src;
          mainImg.alt = alt;
        }
        document.querySelectorAll('[data-gallery-src]').forEach((t) => t.classList.remove('ring-2', 'ring-offset-1', 'ring-slate-900'));
        thumb.classList.add('ring-2', 'ring-offset-1', 'ring-slate-900');
      });
    });

    // Zip live feedback & province auto-fill
    const zipInput = document.getElementById('codZip');
    const zipNotice = document.getElementById('codZipNotice');
    function updateZipFeedback() {
      if (!zipInput || !zipNotice) return { state: 'empty' };
      const info = validateZipStatus(zipInput.value);
      zipNotice.classList.add('hidden');
      zipNotice.className = 'hidden text-xs font-semibold rounded-xl px-3 py-2 border';

      if (info.province && provinceSelect) {
        provinceSelect.value = info.province;
      }

      if (info.state === 'baleares') {
        zipNotice.textContent = 'ℹ️ ' + info.message;
        zipNotice.className = 'text-xs font-semibold rounded-xl px-3 py-2 border bg-sky-50 border-sky-200 text-sky-900';
      } else if (info.state === 'blocked' || info.state === 'invalid') {
        zipNotice.textContent = '⚠️ ' + info.message;
        zipNotice.className = 'text-xs font-semibold rounded-xl px-3 py-2 border bg-rose-50 border-rose-200 text-rose-800';
      }
      return info;
    }

    if (zipInput) {
      zipInput.addEventListener('input', () => {
        zipInput.value = zipInput.value.replace(/\D+/g, '').slice(0, 5);
        updateZipFeedback();
      });
      zipInput.addEventListener('blur', updateZipFeedback);
    }

    function showFormError(msg) {
      const box = document.getElementById('codErrorBox');
      const txt = document.getElementById('codErrorText');
      if (!box || !txt) return;
      txt.textContent = msg;
      box.classList.remove('hidden');
      box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }

    function clearFormError() {
      const box = document.getElementById('codErrorBox');
      if (box) box.classList.add('hidden');
    }

    function showThanksView({ mode, orderNumber, packLabel, total, addressText, phoneText, email, isBaleares }) {
      const mainSection = document.getElementById('landingMainContent');
      const thanksSection = document.getElementById('landingThanksState');
      const stickyBar = document.getElementById('stickyMobileBar');
      if (mainSection) mainSection.classList.add('hidden');
      if (stickyBar) stickyBar.classList.add('hidden');
      if (thanksSection) thanksSection.classList.remove('hidden');

      const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
      const isCard = mode === 'CARD';

      setText('thanksBadge', isCard ? 'Pagado con tarjeta · Confirmado' : 'Pedido recibido');
      setText('thanksTitle', isCard ? '¡Pago confirmado! Tu pedido ya está en preparación' : '¡Gracias! Tu pedido está registrado');
      setText('thanksTotalLabel', isCard ? 'Total pagado con tarjeta (ahorro 2 €):' : 'Total al repartidor (efectivo):');
      setText('thanksOrderNumber', orderNumber || '');
      setText('thanksPack', packLabel || config.shortName);
      setText('thanksTotal', formatEur(total));

      const addrRow = document.getElementById('thanksAddressRow');
      const phoneRow = document.getElementById('thanksPhoneRow');
      if (addressText) {
        setText('thanksAddress', addressText);
        if (addrRow) addrRow.classList.remove('hidden');
      } else if (addrRow) {
        addrRow.classList.add('hidden');
      }
      if (phoneText) {
        setText('thanksPhone', phoneText);
        if (phoneRow) phoneRow.classList.remove('hidden');
      } else if (phoneRow) {
        phoneRow.classList.add('hidden');
      }

      const balearesNote = document.getElementById('thanksBalearesNote');
      if (balearesNote) balearesNote.classList.toggle('hidden', !isBaleares);

      const codStep = document.getElementById('thanksCodNextStep');
      const cardStep = document.getElementById('thanksCardNextStep');
      if (codStep) codStep.classList.toggle('hidden', isCard);
      if (cardStep) cardStep.classList.toggle('hidden', !isCard);

      const waBtn = document.getElementById('thanksWhatsappBtn');
      if (waBtn) {
        if (isCard) {
          waBtn.classList.add('hidden');
        } else {
          waBtn.classList.remove('hidden');
          const waMsg = `Hola KIVANELI, acabo de hacer el pedido ${orderNumber} (${packLabel} · ${formatEur(total)} contra reembolso) para ${addressText || 'mi domicilio'}. Confirmo que los datos son correctos.`;
          waBtn.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(waMsg)}`;
        }
      }

      const trackBtn = document.getElementById('thanksTrackingLink');
      const trackHref = `/seguimiento.html?order=${encodeURIComponent(orderNumber || '')}&created=1&method=${encodeURIComponent(isCard ? 'CARD' : 'COD')}&from=${encodeURIComponent(window.location.pathname || '/tienda')}${isBaleares ? '&baleares=1' : ''}${email ? '&email=' + encodeURIComponent(email) : ''}`;
      if (trackBtn) {
        trackBtn.href = trackHref;
      }

      try {
        sessionStorage.setItem('kivaneli_last_order', JSON.stringify({
          orderNumber: orderNumber || '',
          mode: isCard ? 'CARD' : 'COD',
          packLabel: packLabel || config.shortName,
          total: Number(total || 0),
          addressText: addressText || '',
          phoneText: phoneText || '',
          email: email || '',
          isBaleares: !!isBaleares,
          from: window.location.pathname || '/tienda'
        }));
      } catch (_) {}

      window.scrollTo({ top: 0, behavior: 'smooth' });
      return trackHref;
    }

    function readDraft() {
      try { return JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null'); } catch (_) { return null; }
    }

    function saveDraft(draft) {
      try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch (_) {}
    }

    function restoreDraftToForm(draft) {
      if (!draft || typeof draft !== 'object') return;
      const setVal = (id, val) => { const el = document.getElementById(id); if (el && val) el.value = val; };
      setVal('codName', draft.name);
      setVal('codPhone', draft.phone);
      setVal('codAddress', draft.address);
      setVal('codZip', draft.zip);
      setVal('codCity', draft.city);
      setVal('codProvince', draft.province);
      setVal('codEmail', draft.email);
      if (draft.qty) selectedQty = draft.qty;
      updateZipFeedback();
    }

    // Check Stripe return query params BEFORE normal landing interaction
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('stripe_success') === '1') {
      const paidOrder = urlParams.get('order') || '';
      const qtyParam = parseInt(urlParams.get('qty') || '1', 10);
      const tierForReturn = getTier(qtyParam);
      const paidTotalParam = parseFloat(urlParams.get('total') || '');
      const paidTotal = Number.isFinite(paidTotalParam) ? paidTotalParam : getEffectiveTotal(tierForReturn, 'CARD');
      const emailParam = urlParams.get('email') || '';
      const draft = readDraft();
      const addressText = draft && draft.address ? `${draft.address}, ${draft.zip} ${draft.city} (${draft.province})` : '';
      const phoneText = (draft && draft.phone) || '';
      const packLabel = (draft && draft.packLabel) || tierForReturn.orderLabel;
      const isBaleares = !!(draft && draft.zip && String(draft.zip).startsWith('07'));

      const trackUrlAfterCard = showThanksView({
        mode: 'CARD',
        orderNumber: paidOrder,
        packLabel,
        total: paidTotal,
        addressText,
        phoneText,
        email: emailParam || (draft && draft.email) || '',
        isBaleares
      });

      // Fire Purchase ONLY for confirmed Stripe payment, deduplicated per orderNumber
      const pxKey = 'kiv_px_purchase_' + paidOrder;
      let alreadyTracked = false;
      try { alreadyTracked = sessionStorage.getItem(pxKey) === '1'; } catch (_) {}
      if (!alreadyTracked && paidOrder) {
        const fireCardPurchase = () => {
          if (window.kivaneliTrack) {
            window.kivaneliTrack.purchase({
              orderNumber: paidOrder,
              total: paidTotal,
              itemIds: [config.slug]
            });
            try { sessionStorage.setItem(pxKey, '1'); } catch (_) {}
          }
        };
        fireCardPurchase();
        document.addEventListener('kivaneli:consent-updated', () => {
          try { if (sessionStorage.getItem(pxKey) === '1') return; } catch (_) {}
          fireCardPurchase();
        });
      }
      try { sessionStorage.removeItem(DRAFT_KEY); } catch (_) {}
      // Redirect seamlessly to unified tracking + thank-you page after pixel beacon flushes
      if (paidOrder && trackUrlAfterCard) {
        setTimeout(() => { window.location.replace(trackUrlAfterCard); }, 450);
      }
      return;
    }

    // Cookie-free lightweight funnel beacon (zero PII; never blocks UI or checkout)
    function sendFunnelBeacon(step, extra) {
      try {
        const payload = JSON.stringify({
          action: 'track_funnel',
          step,
          landing_path: window.location.pathname || ('/' + String(config.slug || '').split('-')[0]),
          utm,
          referer: document.referrer || '',
          ...(extra || {})
        });
        if (navigator.sendBeacon) {
          navigator.sendBeacon('/api/customer-actions', new Blob([payload], { type: 'application/json' }));
        } else {
          fetch('/api/customer-actions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true }).catch(() => {});
        }
      } catch (_) {}
    }

    if (urlParams.get('stripe_cancelled') === '1') {
      const draft = readDraft();
      restoreDraftToForm(draft);
      sendFunnelBeacon('checkout_err', {
        payment_method: 'CARD',
        error_code: 'STRIPE_USER_CANCELLED',
        error_message: 'Cliente canceló el pago en Stripe Checkout',
        order_number: urlParams.get('order') || null
      });
      showFormError('Has cancelado el pago con tarjeta y no se ha realizado ningún cargo. Tus datos siguen guardados: puedes intentarlo de nuevo o pedir ahora contra reembolso (0 € hoy, pagas al recibir).');
    }

    // Query backend card-checkout availability (wallet circuit-breaker / default-paused until top-up)
    fetch('/api/customer-actions?action=get_card_status')
      .then((r) => r.json())
      .then((d) => {
        if (d && d.success && d.enabled === false) {
          const msg = d.paused_reason === 'AWAITING_WALLET_TOPUP'
            ? 'Pago con tarjeta disponible próximamente · Completa ahora tu pedido contra reembolso (0 € hoy, pagas al recibir).'
            : 'Pago con tarjeta temporalmente en mantenimiento · Contra reembolso disponible con entrega 24h.';
          applyCardAvailabilityUI(false, msg);
        }
      })
      .catch(() => {});

    const form = document.getElementById('codOrderForm');
    if (form) {
      const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      const touched = new Set();

      function setInlineFieldError(inputId, msg) {
        const input = document.getElementById(inputId);
        if (!input) return;
        let errEl = document.getElementById(inputId + '_inlineErr');
        if (!errEl) {
          errEl = document.createElement('p');
          errEl.id = inputId + '_inlineErr';
          errEl.className = 'text-[11px] font-semibold text-rose-600 mt-1 hidden';
          input.insertAdjacentElement('afterend', errEl);
        }
        const show = !!(msg && touched.has(inputId));
        errEl.textContent = msg || '';
        errEl.classList.toggle('hidden', !show);
        input.classList.toggle('border-rose-500', show);
      }

      function validateLiveFields(forceTouchAll = false) {
        const ids = ['codName', 'codPhone', 'codEmail', 'codAddress', 'codZip', 'codCity', 'codProvince'];
        if (forceTouchAll) ids.forEach(id => touched.add(id));

        const name = (document.getElementById('codName')?.value || '').trim();
        const phoneRaw = (document.getElementById('codPhone')?.value || '').trim();
        const email = (document.getElementById('codEmail')?.value || '').trim().toLowerCase();
        const address = (document.getElementById('codAddress')?.value || '').trim();
        const city = (document.getElementById('codCity')?.value || '').trim();
        const province = (document.getElementById('codProvince')?.value || '').trim();
        const zipInfo = updateZipFeedback();

        const eName = name.length < 3 ? 'Escribe tu nombre y apellidos (mín. 3 caracteres).' : '';
        const ePhone = !normalizeSpanishPhone(phoneRaw) ? 'Teléfono móvil español de 9 dígitos empezando por 6 o 7.' : '';
        const eEmail = (email && !EMAIL_RE.test(email)) ? 'Introduce un correo electrónico válido o déjalo vacío.' : '';
        const eAddr = address.length < 5 ? 'Introduce tu dirección completa (calle, número, piso).' : '';
        const eZip = (zipInfo.state !== 'ok' && zipInfo.state !== 'baleares') ? (zipInfo.message || 'Código postal español inválido (5 dígitos).') : '';
        const eCity = city.length < 2 ? 'Introduce tu ciudad o localidad.' : '';
        const eProv = province.length < 2 ? 'Selecciona tu provincia.' : '';

        setInlineFieldError('codName', eName);
        setInlineFieldError('codPhone', ePhone);
        setInlineFieldError('codEmail', eEmail);
        setInlineFieldError('codAddress', eAddr);
        setInlineFieldError('codZip', eZip);
        setInlineFieldError('codCity', eCity);
        setInlineFieldError('codProvince', eProv);

        const allValid = !(eName || ePhone || eEmail || eAddr || eZip || eCity || eProv);
        const btn = document.getElementById('codSubmitBtn');
        if (btn && !isSubmitting) {
          btn.disabled = !allValid;
          btn.classList.toggle('opacity-55', !allValid);
          btn.classList.toggle('cursor-not-allowed', !allValid);
        }
        return allValid;
      }

      let formStartLogged = false;
      try { formStartLogged = sessionStorage.getItem('kiv_form_start_' + config.slug) === '1'; } catch (_) {}
      const markFormStarted = () => {
        if (formStartLogged) return;
        formStartLogged = true;
        try { sessionStorage.setItem('kiv_form_start_' + config.slug, '1'); } catch (_) {}
        sendFunnelBeacon('form_start', { payment_method: selectedPayment });
        if (window.kivaneliTrack && window.kivaneliTrack.beginCheckoutGa4) {
          const t = getTier(selectedQty);
          window.kivaneliTrack.beginCheckoutGa4({
            total: getEffectiveTotal(t, selectedPayment),
            itemsCount: t.qty,
            item: { id: config.slug, name: config.shortName, price: t.price }
          });
        }
      };

      ['codName', 'codPhone', 'codEmail', 'codAddress', 'codZip', 'codCity', 'codProvince'].forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('focus', markFormStarted, { once: true });
        el.addEventListener('blur', () => { touched.add(id); validateLiveFields(false); });
        el.addEventListener('input', () => { markFormStarted(); if (touched.has(id) || id === 'codPhone' || id === 'codEmail' || id === 'codZip') { touched.add(id); } validateLiveFields(false); });
        el.addEventListener('change', () => { touched.add(id); validateLiveFields(false); });
      });
      validateLiveFields(false);

      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (isSubmitting) return;
        clearFormError();
        if (!validateLiveFields(true)) {
          sendFunnelBeacon('checkout_err', {
            payment_method: selectedPayment,
            error_code: 'CLIENT_VALIDATION',
            error_message: 'Intento de envío con campos incompletos o inválidos'
          });
          return showFormError('Revisa los campos marcados en rojo antes de confirmar tu pedido.');
        }

        const name = (document.getElementById('codName')?.value || '').trim();
        const phoneRaw = (document.getElementById('codPhone')?.value || '').trim();
        const email = (document.getElementById('codEmail')?.value || '').trim().toLowerCase();
        const address = (document.getElementById('codAddress')?.value || '').trim();
        const zip = (document.getElementById('codZip')?.value || '').replace(/\s+/g, '').trim();
        const city = (document.getElementById('codCity')?.value || '').trim();
        const province = (document.getElementById('codProvince')?.value || '').trim();
        const website = (document.getElementById('codWebsite')?.value || '').trim();
        const normalizedPhone = normalizeSpanishPhone(phoneRaw);

        const tier = getTier(selectedQty);
        const effectiveTotal = getEffectiveTotal(tier, selectedPayment);
        const btn = document.getElementById('codSubmitBtn');
        const btnLabel = document.getElementById('codSubmitBtnLabel');
        isSubmitting = true;
        if (btn) btn.disabled = true;
        if (btnLabel) {
          btnLabel.textContent = selectedPayment === 'CARD'
            ? 'Conectando con pasarela segura Stripe...'
            : 'Confirmando tu pedido...';
        }

        if (window.kivaneliTrack) {
          window.kivaneliTrack.initiateCheckout({ total: effectiveTotal, itemsCount: tier.qty, skipGa4: true });
        }

        // Branch A: Secondary CARD payment via Stripe LIVE (-2 EUR applied server-side)
        if (selectedPayment === 'CARD') {
          saveDraft({
            name,
            phone: normalizedPhone,
            email,
            address,
            zip,
            city,
            province,
            qty: tier.qty,
            packLabel: tier.orderLabel
          });

          const orderItemsPayload = [{ id: config.slug, quantity: tier.qty, isImpulse: false, dropeaVariantId: config.dropeaVariantId }];
          let finalPackLabel = tier.orderLabel;
          if (selectedBump && primaryBumpItem) {
            orderItemsPayload.push({ id: primaryBumpItem.slug, quantity: 1, isBump: true });
            finalPackLabel = `${tier.orderLabel} + 1x ${primaryBumpItem.name} (-20%)`;
          }

          const cardPayload = {
            website,
            customer_name: name,
            customer_phone: normalizedPhone,
            customer_email: email,
            customer_address: address,
            customer_zip: zip,
            customer_city: city,
            customer_province: province,
            pack_selected: finalPackLabel,
            return_path: window.location.pathname,
            bump_origin: crossSellOrigin,
            marketing_consent: !!(window.kivaneliConsent && window.kivaneliConsent.hasMarketingConsent()),
            utm,
            items: orderItemsPayload
          };

          try {
            const res = await fetch('/api/create-checkout-session', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(cardPayload)
            });
            const data = await res.json().catch(() => null);
            if (res.status === 409 && data && data.code === 'CARD_UNAVAILABLE_WALLET') {
              isSubmitting = false;
              if (btn) btn.disabled = false;
              applyCardAvailabilityUI(false, 'Pago con tarjeta temporalmente en mantenimiento · Hemos seleccionado contra reembolso para ti.');
              showFormError(data.error || 'El pago con tarjeta no está disponible ahora. Puedes completar tu pedido contra reembolso (0 € hoy, pagas al recibir).');
              return;
            }
            if (!res.ok || !data || data.success !== true || !data.checkout_url) {
              throw new Error((data && data.error) || 'No pudimos abrir el pago con tarjeta ahora mismo. Puedes intentarlo de nuevo o pedir contra reembolso.');
            }
            window.location.href = data.checkout_url;
            return;
          } catch (err) {
            isSubmitting = false;
            if (btn) btn.disabled = false;
            renderSelection();
            showFormError(err.message || 'Error al conectar con Stripe. Tus datos siguen guardados.');
            return;
          }
        }

        // Branch B: Primary COD payment via Dropea (fires Lead / PedidoCOD — NEVER Purchase!)
        const codItemsPayload = [{ id: config.slug, quantity: tier.qty, isImpulse: false, dropeaVariantId: config.dropeaVariantId }];
        let codPackLabel = tier.orderLabel;
        if (selectedBump && primaryBumpItem) {
          codItemsPayload.push({ id: primaryBumpItem.slug, quantity: 1, isBump: true });
          codPackLabel = `${tier.orderLabel} + 1x ${primaryBumpItem.name} (-20%)`;
        }

        const codPayload = {
          website,
          customer_name: name,
          customer_phone: normalizedPhone,
          customer_email: email,
          customer_address: address,
          customer_zip: zip,
          customer_city: city,
          customer_province: province,
          pack_selected: codPackLabel,
          payment_method: 'COD',
          bump_origin: crossSellOrigin,
          marketing_consent: !!(window.kivaneliConsent && window.kivaneliConsent.hasMarketingConsent()),
          utm,
          items: codItemsPayload
        };

        try {
          const res = await fetch('/api/dropea-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(codPayload)
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || data.success !== true) {
            throw new Error((data && data.error) || 'No pudimos tramitar tu pedido ahora mismo. Revisa los datos e inténtalo de nuevo.');
          }

          const confirmedOrderNum = data.order_number;
          const confirmedTotal = typeof data.total_amount === 'number' ? data.total_amount : tier.price;

          if (window.kivaneliTrack) {
            window.kivaneliTrack.leadCod({
              orderNumber: confirmedOrderNum,
              total: confirmedTotal,
              itemIds: codItemsPayload.map(i => i.id),
              contentName: codPackLabel
            });
          }

          const trackUrlAfterCod = showThanksView({
            mode: 'COD',
            orderNumber: confirmedOrderNum,
            packLabel: codPackLabel,
            total: confirmedTotal,
            addressText: `${address}, ${zip} ${city} (${province})`,
            phoneText: normalizedPhone,
            email,
            isBaleares: !!data.is_baleares
          });
          // Redirect seamlessly to unified tracking + thank-you page after Lead/PedidoCOD beacon flushes
          if (confirmedOrderNum && trackUrlAfterCod) {
            setTimeout(() => { window.location.replace(trackUrlAfterCod); }, 450);
          }
        } catch (err) {
          isSubmitting = false;
          if (btn) btn.disabled = false;
          renderSelection();
          showFormError(err.message || 'Error de conexión. Tus datos siguen guardados; inténtalo de nuevo.');
        }
      });
    }

    // Sticky mobile CTA visibility (hide while user is already viewing the COD form)
    const stickyBar = document.getElementById('stickyMobileBar');
    const orderFormBox = document.getElementById('pedido-cod');
    if (stickyBar && orderFormBox && 'IntersectionObserver' in window) {
      const obs = new IntersectionObserver((entries) => {
        const visible = entries[0] && entries[0].isIntersecting;
        stickyBar.classList.toggle('translate-y-full', visible);
      }, { threshold: 0.15 });
      obs.observe(orderFormBox);
    }

    // Hero video sound toggle helper
    const heroVideo = document.getElementById('heroProductVideo');
    const soundBtn = document.getElementById('heroVideoSoundBtn');
    if (heroVideo && soundBtn) {
      soundBtn.addEventListener('click', () => {
        heroVideo.muted = !heroVideo.muted;
        if (heroVideo.paused) heroVideo.play().catch(() => {});
        soundBtn.textContent = heroVideo.muted ? '🔇 Activar sonido' : '🔊 Sonido activado';
      });
    }

    renderSelection();

    // Fire ViewContent once per page view (queued pre-decision or fired once consented)
    let viewFired = false;
    const fireView = () => {
      if (viewFired || !window.kivaneliTrack) return;
      const c = window.kivaneliConsent && window.kivaneliConsent.get && window.kivaneliConsent.get();
      if (c && c.ts && !c.marketing && !c.analytics) return;
      viewFired = true;
      window.kivaneliTrack.viewContent({
        id: config.slug,
        name: config.shortName,
        price: getTier(1).price
      });
    };
    setTimeout(fireView, 600);
    document.addEventListener('kivaneli:consent-updated', fireView);

    // Cookie-free funnel visit + view_content (deduplicated per tab session)
    const visitKey = 'kiv_visit_' + config.slug;
    let visitDone = false;
    try { visitDone = sessionStorage.getItem(visitKey) === '1'; } catch (_) {}
    if (!visitDone) {
      const fireFunnelVisit = () => {
        try { sessionStorage.setItem(visitKey, '1'); } catch (_) {}
        sendFunnelBeacon('visit');
        setTimeout(() => sendFunnelBeacon('view_content'), 1500);
      };
      if ('requestIdleCallback' in window) requestIdleCallback(fireFunnelVisit, { timeout: 1800 });
      else setTimeout(fireFunnelVisit, 900);
    }
  };
})();
