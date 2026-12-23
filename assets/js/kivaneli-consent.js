// GDPR/ePrivacy cookie consent banner with Accept, Reject, and Configure modal.
// Nothing non-essential (analytics/marketing pixels or server CAPI) fires until
// the visitor explicitly consents. Consent choice persists 180 days in localStorage.

(function () {
  const STORAGE_KEY = 'kivaneli_consent_v1';
  const MAX_AGE_DAYS = 180;

  function readConsent() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const ageDays = (Date.now() - parsed.ts) / 86400000;
      if (ageDays > MAX_AGE_DAYS) return null;
      return parsed;
    } catch (e) {
      return null;
    }
  }

  function writeConsent(value) {
    const record = { analytics: !!value.analytics, marketing: !!value.marketing, ts: Date.now() };
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(record)); } catch (e) {}
    document.dispatchEvent(new CustomEvent('kivaneli:consent-updated', { detail: record }));
    return record;
  }

  function injectStyles() {
    if (document.getElementById('kvConsentStyles')) return;
    const style = document.createElement('style');
    style.id = 'kvConsentStyles';
    style.textContent = `
      @media (max-width: 767px) {
        #kvConsentBanner {
          left: 8px !important;
          right: 8px !important;
          bottom: calc(max(var(--kiv-sticky-cta-h, 0px), env(safe-area-inset-bottom, 0px)) + 8px) !important;
          border-radius: 16px !important;
          padding: 11px 12px !important;
        }
        #kvConsentBanner .kv-consent-inner {
          gap: 8px !important;
        }
        #kvConsentBanner .kv-consent-text {
          font-size: 11.5px !important;
          line-height: 1.38 !important;
          flex: 1 1 100% !important;
        }
        #kvConsentBanner .kv-consent-actions {
          width: 100% !important;
          display: grid !important;
          grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
          gap: 6px !important;
        }
        #kvConsentBanner .kv-consent-actions button {
          padding: 8px 6px !important;
          font-size: 11.5px !important;
          text-align: center !important;
          white-space: nowrap !important;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function syncMobileConsentLayout() {
    const root = document.documentElement;
    const banner = document.getElementById('kvConsentBanner');
    if (document.body) {
      if (banner) document.body.setAttribute('data-kiv-consent-open', '1');
      else document.body.removeAttribute('data-kiv-consent-open');
    }
    if (window.innerWidth >= 768) {
      root.style.setProperty('--kiv-sticky-cta-h', '0px');
      root.style.setProperty('--kiv-consent-offset', '0px');
      return;
    }
    const stickyBar = document.getElementById('stickyMobileBar');
    let stickyH = 0;
    if (stickyBar && !stickyBar.classList.contains('hidden') && !stickyBar.classList.contains('translate-y-full')) {
      const style = window.getComputedStyle(stickyBar);
      if (style.display !== 'none' && style.visibility !== 'hidden') {
        stickyH = Math.ceil(stickyBar.getBoundingClientRect().height || stickyBar.offsetHeight || 0);
      }
    }
    root.style.setProperty('--kiv-sticky-cta-h', stickyH + 'px');

    if (banner) {
      const bH = Math.ceil(banner.getBoundingClientRect().height || banner.offsetHeight || 0);
      root.style.setProperty('--kiv-consent-offset', (bH + 8) + 'px');
    } else {
      root.style.setProperty('--kiv-consent-offset', '0px');
    }
  }

  let layoutWatchersAttached = false;
  function attachLayoutWatchers() {
    if (layoutWatchersAttached) return;
    layoutWatchersAttached = true;
    window.addEventListener('resize', syncMobileConsentLayout, { passive: true });
    window.addEventListener('scroll', syncMobileConsentLayout, { passive: true });
    window.addEventListener('load', syncMobileConsentLayout, { passive: true });
    const stickyBar = document.getElementById('stickyMobileBar');
    if (stickyBar && 'MutationObserver' in window) {
      const mo = new MutationObserver(syncMobileConsentLayout);
      mo.observe(stickyBar, { attributes: true, attributeFilter: ['class', 'style'] });
    }
    if ('ResizeObserver' in window) {
      const ro = new ResizeObserver(syncMobileConsentLayout);
      if (stickyBar) ro.observe(stickyBar);
      const banner = document.getElementById('kvConsentBanner');
      if (banner) ro.observe(banner);
      window._kivConsentRO = ro;
    }
  }

  function removeBanner() {
    const b = document.getElementById('kvConsentBanner');
    if (b) b.remove();
    syncMobileConsentLayout();
  }

  function openSettingsModal() {
    if (document.getElementById('kvConsentModal')) return;
    const current = readConsent() || { analytics: false, marketing: false };
    const modal = document.createElement('div');
    modal.id = 'kvConsentModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Configurar preferencias de cookies');
    modal.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(17,24,39,0.62);display:flex;align-items:center;justify-content:center;padding:16px;font-family:Arial,sans-serif;';
    modal.innerHTML = `
      <div style="background:#fff;color:#111827;max-width:460px;width:100%;border-radius:18px;padding:22px;box-shadow:0 20px 50px rgba(0,0,0,0.3);border:1px solid #e5e7eb;">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <h3 style="margin:0;font-size:16px;font-weight:800;">Configurar cookies</h3>
          <button type="button" id="kvCfgClose" aria-label="Cerrar" style="background:#f3f4f6;border:0;width:30px;height:30px;border-radius:999px;font-weight:700;cursor:pointer;">&times;</button>
        </div>
        <p style="margin:0 0 14px;font-size:12.5px;color:#4b5563;line-height:1.5;">
          Elige qué cookies autorizas. Las cookies técnicas son necesarias para tramitar pedidos y seguridad.
        </p>
        <div style="display:flex;flex-direction:column;gap:10px;margin-bottom:16px;">
          <label style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:12px;background:#f9fafb;">
            <span style="font-size:12.5px;"><strong>Técnicas y seguridad</strong><br><span style="color:#6b7280;font-size:11.5px;">Siempre activas para carrito, envío y antifraude.</span></span>
            <input type="checkbox" checked disabled style="margin-top:3px;">
          </label>
          <label style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:12px;cursor:pointer;">
            <span style="font-size:12.5px;"><strong>Analítica y medición (GA4)</strong><br><span style="color:#6b7280;font-size:11.5px;">Nos ayuda a medir rendimiento sin identificarte.</span></span>
            <input type="checkbox" id="kvCfgAnalytics" ${current.analytics ? 'checked' : ''} style="margin-top:3px;width:16px;height:16px;">
          </label>
          <label style="display:flex;align-items:flex-start;justify-content:space-between;gap:10px;padding:10px 12px;border:1px solid #e5e7eb;border-radius:12px;cursor:pointer;">
            <span style="font-size:12.5px;"><strong>Publicidad y píxeles (Meta / TikTok)</strong><br><span style="color:#6b7280;font-size:11.5px;">Activa el píxel 1420543999945424 y medición CAPI.</span></span>
            <input type="checkbox" id="kvCfgMarketing" ${current.marketing ? 'checked' : ''} style="margin-top:3px;width:16px;height:16px;">
          </label>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;">
          <button type="button" id="kvCfgReject" style="background:transparent;color:#374151;border:1px solid #d1d5db;padding:9px 14px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">Rechazar</button>
          <button type="button" id="kvCfgSave" style="background:#111827;color:#fff;border:0;padding:9px 16px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">Guardar preferencias</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);
    const closeAll = () => {
      modal.remove();
      removeBanner();
    };
    document.getElementById('kvCfgClose').addEventListener('click', () => modal.remove());
    document.getElementById('kvCfgReject').addEventListener('click', () => {
      writeConsent({ analytics: false, marketing: false });
      closeAll();
    });
    document.getElementById('kvCfgSave').addEventListener('click', () => {
      writeConsent({
        analytics: !!document.getElementById('kvCfgAnalytics').checked,
        marketing: !!document.getElementById('kvCfgMarketing').checked
      });
      closeAll();
    });
  }

  function injectBanner() {
    if (document.getElementById('kvConsentBanner')) return;
    injectStyles();
    const el = document.createElement('div');
    el.id = 'kvConsentBanner';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Preferencias de cookies');
    el.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:99999;background:#181514;color:#fff;padding:16px 18px;font-family:Arial,sans-serif;box-shadow:0 -6px 24px rgba(0,0,0,.28);';
    el.innerHTML = `
      <div class="kv-consent-inner" style="max-width:1100px;margin:0 auto;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;">
        <p class="kv-consent-text" style="margin:0;font-size:12.5px;line-height:1.5;flex:1 1 320px;color:#e8e4e1;">
          Usamos cookies propias y de terceros para analítica y publicidad. Puedes aceptar, rechazar o configurar tus preferencias en nuestra
          <a href="/cookies" style="color:#f2b8b5;text-decoration:underline;">Política de Cookies</a> y
          <a href="/privacidad" style="color:#f2b8b5;text-decoration:underline;">Privacidad</a>.
        </p>
        <div class="kv-consent-actions" style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" id="kvConsentConfig" style="background:transparent;color:#e5e7eb;border:1px solid #6b6764;padding:9px 14px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">Configurar</button>
          <button type="button" id="kvConsentReject" style="background:transparent;color:#fff;border:1px solid #9ca3af;padding:9px 14px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">Rechazar</button>
          <button type="button" id="kvConsentAccept" style="background:#c9184a;color:#fff;border:none;padding:9px 16px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">Aceptar</button>
        </div>
      </div>
    `;
    document.body.appendChild(el);
    if (window._kivConsentRO) window._kivConsentRO.observe(el);
    syncMobileConsentLayout();
    requestAnimationFrame(syncMobileConsentLayout);
    document.getElementById('kvConsentConfig').addEventListener('click', openSettingsModal);
    document.getElementById('kvConsentAccept').addEventListener('click', () => {
      writeConsent({ analytics: true, marketing: true });
      removeBanner();
    });
    document.getElementById('kvConsentReject').addEventListener('click', () => {
      writeConsent({ analytics: false, marketing: false });
      removeBanner();
    });
  }

  function injectFooterLink() {
    if (document.getElementById('kvConsentReopenBtn')) return;
    const footer = document.querySelector('footer') || document.querySelector('.max-w-3xl');
    if (!footer) return;
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-top:12px;text-align:center;';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'kvConsentReopenBtn';
    btn.textContent = 'Configurar cookies';
    btn.style.cssText = 'background:transparent;border:0;color:inherit;opacity:0.8;text-decoration:underline;font-size:11.5px;font-weight:600;cursor:pointer;padding:4px 8px;';
    btn.addEventListener('click', openSettingsModal);
    wrap.appendChild(btn);
    footer.appendChild(wrap);
  }

  const existing = readConsent();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      injectStyles();
      injectFooterLink();
      if (!existing) injectBanner();
      attachLayoutWatchers();
      syncMobileConsentLayout();
    });
  } else {
    injectStyles();
    injectFooterLink();
    if (!existing) injectBanner();
    attachLayoutWatchers();
    syncMobileConsentLayout();
  }

  window.kivaneliConsent = {
    get: () => readConsent() || { analytics: false, marketing: false },
    hasMarketingConsent: () => !!(readConsent() || {}).marketing,
    hasAnalyticsConsent: () => !!(readConsent() || {}).analytics,
    openSettings: openSettingsModal,
    syncLayout: syncMobileConsentLayout,
    reset: () => { try { localStorage.removeItem(STORAGE_KEY); } catch (e) {} }
  };
})();
