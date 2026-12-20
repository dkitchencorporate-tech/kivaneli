(function () {
  'use strict';

  var ROUTE_META = {
    '/': { href: '/', label: '← Volver a KIVANELI Tienda' },
    '/tienda': { href: '/tienda', label: '← Volver a KIVANELI Tienda' },
    '/tienda.html': { href: '/tienda', label: '← Volver a KIVANELI Tienda' },
    '/belleza': { href: '/belleza', label: '← Volver a KIVANELI Belleza' },
    '/belleza.html': { href: '/belleza', label: '← Volver a KIVANELI Belleza' },
    '/bolsas': { href: '/bolsas', label: '← Volver a Bolsas al Vacío' },
    '/bolsas.html': { href: '/bolsas', label: '← Volver a Bolsas al Vacío' },
    '/cepillo': { href: '/cepillo', label: '← Volver al Cepillo Vapor Mascotas' },
    '/cepillo.html': { href: '/cepillo', label: '← Volver al Cepillo Vapor Mascotas' },
    '/perchas': { href: '/perchas', label: '← Volver a Perchas Mágicas' },
    '/perchas.html': { href: '/perchas', label: '← Volver a Perchas Mágicas' },
    '/espejo': { href: '/espejo', label: '← Volver al Espejo LED Recargable' },
    '/espejo.html': { href: '/espejo', label: '← Volver al Espejo LED Recargable' },
    '/organizador': { href: '/organizador', label: '← Volver al Organizador de Maquillaje' },
    '/organizador.html': { href: '/organizador', label: '← Volver al Organizador de Maquillaje' },
    '/limpiador': { href: '/limpiador', label: '← Volver al Limpiador Facial Recargable' },
    '/limpiador.html': { href: '/limpiador', label: '← Volver al Limpiador Facial Recargable' },
    '/seguimiento': { href: '/seguimiento.html', label: '← Volver al seguimiento de pedido' },
    '/seguimiento.html': { href: '/seguimiento.html', label: '← Volver al seguimiento de pedido' }
  };

  var BEAUTY_STORE_PATHS = {};

  var LEGAL_PATHS = {
    '/aviso-legal': true,
    '/aviso-legal.html': true,
    '/privacidad': true,
    '/privacidad.html': true,
    '/politica-privacidad': true,
    '/politica-privacidad.html': true,
    '/cookies': true,
    '/cookies.html': true,
    '/terminos': true,
    '/terminos.html': true,
    '/politica-devoluciones': true,
    '/politica-devoluciones.html': true
  };

  function normalizePath(raw) {
    if (!raw || typeof raw !== 'string') return '';
    var cleaned = raw.trim().split('?')[0].split('#')[0];
    if (!cleaned.startsWith('/')) cleaned = '/' + cleaned;
    if (cleaned.length > 1 && cleaned.endsWith('/')) cleaned = cleaned.slice(0, -1);
    return cleaned.toLowerCase();
  }

  function resolveOrigin() {
    var params = new URLSearchParams(window.location.search);
    var fromParam = normalizePath(params.get('from'));
    if (fromParam && ROUTE_META[fromParam]) {
      return ROUTE_META[fromParam];
    }
    if (fromParam && BEAUTY_STORE_PATHS[fromParam]) {
      return { href: fromParam, label: '← Volver a KIVANELI' };
    }

    if (document.referrer) {
      try {
        var refUrl = new URL(document.referrer);
        if (refUrl.origin === window.location.origin) {
          var refPath = normalizePath(refUrl.pathname);
          if (ROUTE_META[refPath]) {
            return ROUTE_META[refPath];
          }
          if (BEAUTY_STORE_PATHS[refPath]) {
            return { href: refPath, label: '← Volver a KIVANELI' };
          }
        }
      } catch (_) {}
    }

    return ROUTE_META['/tienda'];
  }

  function initLegalBack() {
    var target = resolveOrigin();
    var link = document.getElementById('legalBackLink') || document.querySelector('a[href="index.html"]');
    if (link) {
      link.setAttribute('href', target.href);
      link.textContent = target.label;
    }

    // Preserve ?from= when navigating between legal pages
    var anchors = document.querySelectorAll('a[href]');
    anchors.forEach(function (a) {
      var href = a.getAttribute('href') || '';
      if (!href || href.startsWith('http') || href.startsWith('mailto:') || href.startsWith('#')) return;
      var pathOnly = normalizePath(href);
      if (LEGAL_PATHS[pathOnly] && href.indexOf('from=') === -1) {
        var sep = href.indexOf('?') === -1 ? '?' : '&';
        a.setAttribute('href', href + sep + 'from=' + encodeURIComponent(target.href));
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLegalBack);
  } else {
    initLegalBack();
  }
})();
