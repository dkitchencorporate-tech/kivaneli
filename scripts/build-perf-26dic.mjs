import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const sharp = require('/tmp/build-26dic/node_modules/sharp');

const MAP = [
  { slug: 'bolsas', file: 'bolsas.html', heroSrc: 'assets/images/cod/bolsas/imagen-1-armario-lleno.webp', thumbSrc: 'assets/images/cod/bolsas/imagen-2-doble-espacio.webp' },
  { slug: 'cepillo', file: 'cepillo.html', heroSrc: 'assets/images/cod/cepillo/imagen-1-adios-pelos.webp', thumbSrc: 'assets/images/cod/cepillo/imagen-3-primer-plano.webp' },
  { slug: 'perchas', file: 'perchas.html', heroSrc: 'assets/images/cod/perchas/imagen-1-sin-taladro.webp', thumbSrc: 'assets/images/cod/perchas/original-proveedor-0.jpg' },
  { slug: 'espejo', file: 'espejo.html', heroSrc: 'assets/images/cod/espejo/imagen-1-hero.jpg', thumbSrc: 'assets/images/cod/espejo/imagen-0-portada-comercial.webp' },
  { slug: 'organizador', file: 'organizador.html', heroSrc: 'assets/images/cod/organizador/imagen-1-hero.jpg', thumbSrc: 'assets/images/cod/organizador/imagen-0-portada-comercial.webp' },
  { slug: 'limpiador', file: 'limpiador.html', heroSrc: 'assets/images/cod/limpiador/imagen-1-hero.jpg', thumbSrc: 'assets/images/cod/limpiador/imagen-0-portada-comercial.webp' }
];

async function encodeUnderLimit(src, dest, width, maxBytes) {
  for (const q of [76, 68, 60, 52, 44]) {
    await sharp(src).resize(width, width, { fit: 'inside', withoutEnlargement: true }).webp({ quality: q, effort: 6 }).toFile(dest);
    const bytes = fs.statSync(dest).size;
    if (bytes < maxBytes) return { q, bytes };
  }
  const bytes = fs.statSync(dest).size;
  throw new Error(`Could not compress ${dest} below ${maxBytes} bytes (got ${bytes})`);
}

const sizes = {};
for (const m of MAP) {
  const heroOut = `assets/images/cod/${m.slug}/hero-800.webp`;
  const thumbOut = `assets/images/cod/${m.slug}/thumb-600.webp`;
  const hr = await encodeUnderLimit(m.heroSrc, heroOut, 800, 79500);
  const tr = await encodeUnderLimit(m.thumbSrc, thumbOut, 600, 59500);
  sizes[m.slug] = { heroOut, heroBytes: hr.bytes, heroQ: hr.q, thumbOut, thumbBytes: tr.bytes, thumbQ: tr.q };
  console.log('OPTIMIZED', m.slug, JSON.stringify(sizes[m.slug]));

  let html = fs.readFileSync(m.file, 'utf8');
  html = html.replace(
    /<link rel="preload" as="image" href="[^"]+" fetchpriority="high">/,
    `<link rel="preload" as="image" href="/${heroOut}" fetchpriority="high">`
  );
  html = html.replace(
    /(<video id="heroProductVideo"[^>]*?)preload="metadata" poster="[^"]+"/,
    `$1preload="none" poster="/${heroOut}"`
  );
  html = html.replace(
    new RegExp(`<img src="/${m.thumbSrc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`),
    `<img src="/${thumbOut}"`
  );
  fs.writeFileSync(m.file, html, 'utf8');
}

// Add idle MP4 loader inside assets/js/cod-landing.js so autoplay MP4 never slows down LCP poster
let codJs = fs.readFileSync('assets/js/cod-landing.js', 'utf8');
if (!codJs.includes('kivIdleVideoLoad')) {
  const snippet = [
    "if (heroVideo && heroVideo.getAttribute('preload') === 'none') {",
    '      const kivIdleVideoLoad = () => {',
    '        try { heroVideo.load(); heroVideo.play().catch(() => {}); } catch (_) {}',
    '      };',
    "      if (document.readyState === 'complete') setTimeout(kivIdleVideoLoad, 650);",
    "      else window.addEventListener('load', () => setTimeout(kivIdleVideoLoad, 650), { once: true });",
    '    }',
    '    if (heroVideo && soundBtn) {'
  ].join('\n');
  codJs = codJs.replace('if (heroVideo && soundBtn) {', snippet);
  fs.writeFileSync('assets/js/cod-landing.js', codJs, 'utf8');
}

// Replace Tailwind CDN script with compiled CSS link across all root HTML files
for (const f of fs.readdirSync('.').filter(x => x.endsWith('.html'))) {
  const s = fs.readFileSync(f, 'utf8');
  const re = /<script\s+src="https:\/\/cdn\.tailwindcss\.com"[^>]*><\/script>/gi;
  if (re.test(s)) {
    fs.writeFileSync(f, s.replace(re, '<link rel="stylesheet" href="/assets/css/tailwind-compiled.min.css">'), 'utf8');
    console.log('SWAPPED_TAILWIND_IN', f);
  }
}

fs.mkdirSync('/tmp/audit-26dic-out', { recursive: true });
fs.writeFileSync('/tmp/audit-26dic-out/webp_sizes.json', JSON.stringify(sizes, null, 2));
