// Shared lightweight motion & sticky ticker controller for KIVANELI storefront & landings.
(function () {
  const TICKER_MESSAGES = [
    '🚚 Envío 24h Península incluido · 48–72h Baleares · Almacén en España',
    '💶 0 € hoy contra reembolso · o ahorra 2,00 € pagando con tarjeta',
    '🛡️ 14 días de devolución · 2 años de garantía legal · Compra sin registro'
  ];

  function initTicker() {
    const el = document.getElementById('kivStickyTickerText');
    if (!el) return;
    let idx = 0;
    setInterval(() => {
      el.classList.add('is-fading');
      setTimeout(() => {
        idx = (idx + 1) % TICKER_MESSAGES.length;
        el.textContent = TICKER_MESSAGES[idx];
        el.classList.remove('is-fading');
      }, 280);
    }, 3800);
  }

  function initScrollReveal() {
    const els = document.querySelectorAll('.reveal');
    if (!els.length) return;
    if (!('IntersectionObserver' in window)) {
      els.forEach(el => el.classList.add('is-visible'));
      return;
    }
    const obs = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -24px 0px' });
    els.forEach(el => obs.observe(el));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { initTicker(); initScrollReveal(); });
  } else {
    initTicker();
    initScrollReveal();
  }
})();
