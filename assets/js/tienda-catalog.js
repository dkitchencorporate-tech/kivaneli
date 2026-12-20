// Data-driven storefront catalog for kivaneli.es/tienda.
// Adding a new product or category each week (Tecnología, Juguetes, Belleza, Hogar, etc.)
// only requires appending an object here — zero redesign needed.

window.KIVANELI_TIENDA_DATA = {
  // Categories order. Only categories with >=1 active product appear as filter pills automatically.
  categories: [
    { id: 'all', label: 'Todos' },
    { id: 'hogar', label: 'Hogar' },
    { id: 'mascotas', label: 'Mascotas' },
    { id: 'cocina', label: 'Cocina y Baño' },
    { id: 'tecnologia', label: 'Tecnología' },
    { id: 'juguetes', label: 'Juguetes' },
    { id: 'belleza', label: 'Belleza' }
  ],
  products: [
    {
      id: 'bolsas-vacio-pack-2',
      category: 'hogar',
      categoryLabel: 'Hogar · Organización',
      name: 'Pack de 2 Bolsas al Vacío Sin Bomba',
      benefit: 'Duplica el espacio de tu armario o maleta presionando con las manos, sin aspiradora.',
      image: '/assets/images/cod/bolsas/imagen-2-doble-espacio.webp',
      imageAlt: 'Pack de 2 bolsas de almacenamiento al vacío sin bomba',
      codPrice: '29,99 €',
      cardPrice: '27,99 €',
      url: '/bolsas',
      ctaLabel: 'Ver oferta y pedir',
      active: true
    },
    {
      id: 'cepillo-vapor-mascotas',
      category: 'mascotas',
      categoryLabel: 'Mascotas · Cuidado diario',
      name: 'Cepillo de Vapor para Mascotas (Blanco)',
      benefit: 'Retira el pelo suelto de perro o gato con micro-bruma suave sin que vuele por el sofá.',
      image: '/assets/images/cod/cepillo/imagen-1-adios-pelos.webp',
      imageAlt: 'Cepillo de vapor recargable USB para mascotas en color blanco',
      codPrice: '24,99 €',
      cardPrice: '22,99 €',
      url: '/cepillo',
      ctaLabel: 'Ver oferta y pedir',
      active: true
    },
    {
      id: 'perchas-ventosa-pack-2',
      category: 'cocina',
      categoryLabel: 'Cocina y Baño · Sin obra',
      name: 'Pack de 2 Perchas Dobles de Ventosa Sin Taladro',
      benefit: 'Cuelga toallas o utensilios en 3 segundos en azulejo o cristal sin agujerear la pared.',
      image: '/assets/images/cod/perchas/imagen-1-sin-taladro.webp',
      imageAlt: 'Pack de 2 perchas dobles de ventosa extrafuerte sin taladro',
      codPrice: '29,99 €',
      cardPrice: '27,99 €',
      url: '/perchas',
      ctaLabel: 'Ver oferta y pedir',
      active: true
    },
    {
      id: 'espejo-led-recargable',
      category: 'belleza',
      categoryLabel: 'Belleza · Luz y comodidad',
      name: 'Espejo LED Recargable (3 Tonos de Luz)',
      benefit: 'Luz cálida, neutra o fría con control táctil y carga USB-C para retocarte sin sombras en el coche o de viaje.',
      image: '/assets/images/cod/espejo/imagen-0-portada-comercial.webp',
      imageAlt: 'Espejo LED recargable USB-C con marco luminoso táctil',
      codPrice: '29,99 €',
      cardPrice: '27,99 €',
      url: '/espejo',
      ctaLabel: 'Ver oferta y pedir',
      active: true
    },
    {
      id: 'organizador-maquillaje-2-cajones',
      category: 'belleza',
      categoryLabel: 'Belleza · Orden en tocador',
      name: 'Organizador de Maquillaje 2 Cajones',
      benefit: 'Acrílico transparente con 2 cajones antideslizantes y bandeja superior para tener brochas y labiales siempre a la vista.',
      image: '/assets/images/cod/organizador/imagen-0-portada-comercial.webp',
      imageAlt: 'Organizador de maquillaje transparente en acrílico con 2 cajones y bandeja superior',
      codPrice: '34,99 €',
      cardPrice: '32,99 €',
      url: '/organizador',
      ctaLabel: 'Ver oferta y pedir',
      active: true
    },
    {
      id: 'limpiador-facial-poros-recargable',
      category: 'belleza',
      categoryLabel: 'Belleza · Rutina diaria',
      name: 'Limpiador Facial Rutina de Limpieza Recargable',
      benefit: 'Dispositivo compacto recargable por USB con intensidad regulable para completar tu rutina facial diaria con comodidad.',
      image: '/assets/images/cod/limpiador/imagen-0-portada-comercial.webp',
      imageAlt: 'Limpiador facial rutina de limpieza recargable USB en diseño blanco ergonómico',
      codPrice: '29,99 €',
      cardPrice: '27,99 €',
      url: '/limpiador',
      ctaLabel: 'Ver oferta y pedir',
      active: true
    }
  ]
};

(function () {
  function initTiendaStorefront() {
    const data = window.KIVANELI_TIENDA_DATA;
    if (!data) return;

    const activeProducts = data.products.filter(p => p.active !== false);
    const activeCatIds = new Set(activeProducts.map(p => p.category));
    const visibleCategories = data.categories.filter(c => c.id === 'all' || activeCatIds.has(c.id));

    let currentCat = 'all';
    const params = new URLSearchParams(window.location.search);
    const qsCat = (params.get('cat') || '').toLowerCase().trim();
    if (qsCat && activeCatIds.has(qsCat)) currentCat = qsCat;

    const pillsWrap = document.getElementById('tiendaCategoryPills');
    const gridWrap = document.getElementById('tiendaProductsGrid');
    const countLabel = document.getElementById('tiendaCountLabel');

    function renderPills() {
      if (!pillsWrap) return;
      pillsWrap.innerHTML = visibleCategories.map((c) => {
        const active = c.id === currentCat;
        return `
          <button type="button" data-cat-filter="${c.id}" aria-pressed="${active ? 'true' : 'false'}"
            class="px-4 py-2 rounded-full text-xs font-bold transition whitespace-nowrap border ${active
              ? 'bg-[#111827] text-white border-[#111827] shadow-sm'
              : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'}">
            ${c.label}
          </button>
        `;
      }).join('');

      pillsWrap.querySelectorAll('[data-cat-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          currentCat = btn.getAttribute('data-cat-filter') || 'all';
          renderPills();
          renderProducts();
        });
      });
    }

    function renderProducts() {
      if (!gridWrap) return;
      const list = currentCat === 'all'
        ? activeProducts
        : activeProducts.filter(p => p.category === currentCat);

      if (countLabel) {
        countLabel.textContent = `${list.length} ${list.length === 1 ? 'producto disponible' : 'productos disponibles'}`;
      }

      gridWrap.innerHTML = list.map((p) => `
        <article class="kiv-card card-lift rounded-3xl overflow-hidden flex flex-col">
          <a href="${p.url}" class="block relative aspect-square bg-white overflow-hidden border-b border-slate-100">
            <img src="${p.image}" alt="${p.imageAlt}" loading="eager" class="w-full h-full object-contain hover:scale-[1.03] transition duration-300">
            <span class="absolute top-3 left-3 bg-[#0E1116]/90 backdrop-blur text-white text-[10.5px] font-bold px-3 py-1 rounded-full shadow-sm">
              ${p.categoryLabel}
            </span>
            <span class="absolute top-3 right-3 bg-emerald-700 text-white text-[10px] font-extrabold px-2.5 py-1 rounded-full shadow-sm">
              Envío 24h
            </span>
          </a>

          <div class="p-5 flex-1 flex flex-col justify-between gap-4">
            <div class="space-y-1.5">
              <h2 class="font-display text-lg font-extrabold text-[#0E1116] leading-snug">
                <a href="${p.url}" class="hover:text-[#C2410C] transition">${p.name}</a>
              </h2>
              <p class="text-sm text-slate-600 leading-relaxed">${p.benefit}</p>
            </div>

            <div class="space-y-3 pt-2 border-t border-slate-100">
              <div class="grid grid-cols-2 gap-2.5 text-xs">
                <div class="bg-[#F6F5F1] rounded-2xl p-3 border border-slate-200/80">
                  <div class="text-[10px] font-bold uppercase tracking-wide text-slate-500">Contra reembolso</div>
                  <div class="text-lg font-black text-[#0E1116] num-tabular leading-tight mt-0.5">${p.codPrice}</div>
                  <div class="text-[10px] text-slate-500">0 € hoy · al recibir</div>
                </div>
                <div class="bg-emerald-50/80 rounded-2xl p-3 border border-emerald-200">
                  <div class="text-[10px] font-bold uppercase tracking-wide text-emerald-800">Con tarjeta (-2 €)</div>
                  <div class="text-lg font-black text-emerald-800 num-tabular leading-tight mt-0.5">${p.cardPrice}</div>
                  <div class="text-[10px] text-emerald-700 font-semibold">Envío incluido</div>
                </div>
              </div>

              <a href="${p.url}" class="cta-primary cta-shimmer block w-full text-center font-extrabold text-sm py-3.5 px-4 rounded-2xl">
                ${p.ctaLabel} →
              </a>
            </div>
          </div>
        </article>
      `).join('') + ((currentCat === 'all' || currentCat === 'belleza') ? `
        <article class="rounded-3xl overflow-hidden flex flex-col justify-between p-6 border-2 border-[#D48B80]/45 bg-gradient-to-br from-[#FAF7F2] via-[#F6EAE7] to-white shadow-lg md:col-span-3">
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div class="space-y-2 max-w-2xl">
              <span class="inline-flex items-center gap-1.5 bg-white text-[#B86B60] border border-[#D48B80]/40 text-[11px] font-extrabold uppercase tracking-wider px-3 py-1 rounded-full">
                ✨ Espacio Exclusivo · KIVANELI Belleza
              </span>
              <h2 class="font-display text-2xl sm:text-3xl font-extrabold text-[#181514] leading-tight">
                Entra en la web completa de Belleza, Club Amigas y Bolsa de Sorteos
              </h2>
              <p class="text-sm text-stone-600 leading-relaxed">
                Descubre nuestra experiencia dedicada de Belleza con los 3 accesorios seleccionados, vídeos paso a paso, Club de Amigas con doble regalo y registro en la bolsa mensual de sorteos.
              </p>
            </div>
            <a href="/belleza" class="shrink-0 bg-[#181514] hover:bg-[#B86B60] text-white font-extrabold text-sm py-4 px-7 rounded-2xl text-center transition shadow-md">
              Ir a KIVANELI Belleza →
            </a>
          </div>
        </article>
      ` : '');
    }

    renderPills();
    renderProducts();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTiendaStorefront);
  } else {
    initTiendaStorefront();
  }
})();
