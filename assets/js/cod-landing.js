// Shared mobile-first COD landing engine for /bolsas, /cepillo, and /perchas.
// Handles upsell tiers, Spanish phone & postal-code validation (Península + Baleares;
// blocks Canarias/Ceuta/Melilla), province auto-fill, UTM persistence, Meta/TikTok/GA4
// tracking via kivaneli-pixels.js, sticky mobile CTA, and resilient POST /api/dropea-order.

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
    if (/^[6789]\d{8}$/.test(clean)) return '+34' + clean;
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
        message: 'Lo sentimos, de momento no realizamos envíos contra reembolso a Canarias, Ceuta ni Melilla (solo Península y Baleares).'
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
        message: 'Envío a Baleares disponible (plazo habitual 48–72h laborables con GLS, pago contra reembolso incluido).'
      };
    }
    return { state: 'ok', zip, province };
  }

  window.initCodLanding = function initCodLanding(config) {
    const utm = captureAndGetUtm();
    let selectedQty = config.defaultQty || 1;
    let isSubmitting = false;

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

    function renderTierSelection() {
      const tier = getTier(selectedQty);
      document.querySelectorAll('[data-tier-qty]').forEach((card) => {
        const q = parseInt(card.getAttribute('data-tier-qty'), 10);
        const active = q === selectedQty;
        card.setAttribute('aria-pressed', active ? 'true' : 'false');
        card.classList.toggle('tier-active', active);
        const radio = card.querySelector('.tier-radio-dot');
        if (radio) radio.classList.toggle('opacity-100', active);
      });

      const totalStr = formatEur(tier.price);
      const summaryLabel = document.getElementById('codSelectedLabel');
      const summaryTotal = document.getElementById('codSummaryTotal');
      const submitBtnTotal = document.getElementById('codSubmitTotal');
      const stickyTotal = document.getElementById('stickyBarTotal');

      if (summaryLabel) summaryLabel.textContent = tier.summaryLabel;
      if (summaryTotal) summaryTotal.textContent = totalStr;
      if (submitBtnTotal) submitBtnTotal.textContent = totalStr;
      if (stickyTotal) stickyTotal.textContent = totalStr;
    }

    document.querySelectorAll('[data-tier-qty]').forEach((card) => {
      card.addEventListener('click', () => {
        selectedQty = parseInt(card.getAttribute('data-tier-qty'), 10) || 1;
        renderTierSelection();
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

    const form = document.getElementById('codOrderForm');
    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (isSubmitting) return;
        clearFormError();

        const name = (document.getElementById('codName')?.value || '').trim();
        const phoneRaw = (document.getElementById('codPhone')?.value || '').trim();
        const email = (document.getElementById('codEmail')?.value || '').trim().toLowerCase();
        const address = (document.getElementById('codAddress')?.value || '').trim();
        const zip = (document.getElementById('codZip')?.value || '').replace(/\s+/g, '').trim();
        const city = (document.getElementById('codCity')?.value || '').trim();
        const province = (document.getElementById('codProvince')?.value || '').trim();
        const website = (document.getElementById('codWebsite')?.value || '').trim();

        if (name.length < 3) return showFormError('Por favor, escribe tu nombre y apellidos.');
        const normalizedPhone = normalizeSpanishPhone(phoneRaw);
        if (!normalizedPhone) {
          return showFormError('Introduce un teléfono móvil español válido de 9 dígitos (por ejemplo, 612 345 678).');
        }
        if (address.length < 5) {
          return showFormError('Introduce tu dirección completa (calle, número, piso y puerta).');
        }
        const zipInfo = updateZipFeedback();
        if (zipInfo.state !== 'ok' && zipInfo.state !== 'baleares') {
          return showFormError(zipInfo.message || 'Introduce un código postal válido de Península o Baleares (5 dígitos).');
        }
        if (city.length < 2) return showFormError('Introduce tu ciudad o localidad.');
        if (province.length < 2) return showFormError('Selecciona tu provincia.');

        const tier = getTier(selectedQty);
        const btn = document.getElementById('codSubmitBtn');
        const btnLabel = document.getElementById('codSubmitBtnLabel');
        isSubmitting = true;
        if (btn) btn.disabled = true;
        if (btnLabel) btnLabel.textContent = 'Confirmando tu pedido...';

        if (window.kivaneliTrack) {
          window.kivaneliTrack.initiateCheckout({ total: tier.price, itemsCount: tier.qty });
        }

        const payload = {
          website,
          customer_name: name,
          customer_phone: normalizedPhone,
          customer_email: email,
          customer_address: address,
          customer_zip: zip,
          customer_city: city,
          customer_province: province,
          pack_selected: tier.orderLabel,
          payment_method: 'COD',
          utm,
          items: [{ id: config.slug, quantity: tier.qty, isImpulse: false, dropeaVariantId: config.dropeaVariantId }]
        };

        try {
          const res = await fetch('/api/dropea-order', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || data.success !== true) {
            throw new Error((data && data.error) || 'No pudimos tramitar tu pedido ahora mismo. Revisa los datos e inténtalo de nuevo.');
          }

          const confirmedOrderNum = data.order_number;
          const confirmedTotal = typeof data.total_amount === 'number' ? data.total_amount : tier.price;

          if (window.kivaneliTrack) {
            window.kivaneliTrack.purchase({
              orderNumber: confirmedOrderNum,
              total: confirmedTotal,
              itemIds: [config.slug]
            });
          }

          const mainSection = document.getElementById('landingMainContent');
          const thanksSection = document.getElementById('landingThanksState');
          const stickyBar = document.getElementById('stickyMobileBar');
          if (mainSection) mainSection.classList.add('hidden');
          if (stickyBar) stickyBar.classList.add('hidden');
          if (thanksSection) thanksSection.classList.remove('hidden');

          const setText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
          setText('thanksOrderNumber', confirmedOrderNum);
          setText('thanksPack', tier.orderLabel);
          setText('thanksTotal', formatEur(confirmedTotal));
          setText('thanksAddress', `${address}, ${zip} ${city} (${province})`);
          setText('thanksPhone', normalizedPhone);

          const balearesNote = document.getElementById('thanksBalearesNote');
          if (balearesNote) balearesNote.classList.toggle('hidden', !data.is_baleares);

          const waBtn = document.getElementById('thanksWhatsappBtn');
          if (waBtn) {
            const waMsg = `Hola KIVANELI, acabo de hacer el pedido ${confirmedOrderNum} (${tier.orderLabel} · ${formatEur(confirmedTotal)} contra reembolso) para ${address}, ${zip} ${city}. Confirmo que los datos son correctos.`;
            waBtn.href = `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(waMsg)}`;
          }

          const trackBtn = document.getElementById('thanksTrackingLink');
          if (trackBtn) {
            trackBtn.href = `/seguimiento.html?order=${encodeURIComponent(confirmedOrderNum)}${email ? '&email=' + encodeURIComponent(email) : ''}`;
          }

          window.scrollTo({ top: 0, behavior: 'smooth' });
        } catch (err) {
          showFormError(err.message || 'Error de conexión. Tus datos siguen guardados; inténtalo de nuevo.');
          isSubmitting = false;
          if (btn) btn.disabled = false;
          if (btnLabel) btnLabel.innerHTML = `PEDIR CONTRA REEMBOLSO · <span id="codSubmitTotal">${formatEur(tier.price)}</span>`;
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

    renderTierSelection();

    // Fire ViewContent once pixels are ready
    const fireView = () => {
      if (window.kivaneliTrack) {
        window.kivaneliTrack.viewContent({
          id: config.slug,
          name: config.shortName,
          price: getTier(1).price
        });
      }
    };
    setTimeout(fireView, 600);
    document.addEventListener('kivaneli:consent-updated', fireView);
  };
})();
