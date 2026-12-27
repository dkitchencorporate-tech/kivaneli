import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/tmp/pw-26dic/node_modules/playwright');

const PROD_BASE = process.env.PROD_BASE_URL || 'https://kivaneli.es';
const PREVIEW_BASE = process.env.PREVIEW_BASE_URL || 'https://kivaneli-git-feat-perf-26dic-architect-project.vercel.app';
const OUT_DIR = process.env.AUDIT_OUT_DIR || '/tmp/audit-26dic-out';
const SLUGS = ['bolsas', 'cepillo', 'perchas', 'espejo', 'organizador', 'limpiador'];

fs.mkdirSync(OUT_DIR, { recursive: true });

function intersect(a, b) {
  if (!a || !b) return false;
  const ox = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const oy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return ox > 1 && oy > 1;
}

async function waitSettle(page) {
  await page.waitForTimeout(1200);
  await page.evaluate(() => window.kivaneliConsent && window.kivaneliConsent.syncLayout && window.kivaneliConsent.syncLayout());
  await page.waitForTimeout(300);
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const failures = [];
  const report = {
    timestamp: new Date().toISOString(),
    prodBase: PROD_BASE,
    previewBase: PREVIEW_BASE,
    landings: {},
    desktop: {},
    checkoutFrictionTest: null,
    failures
  };

  try {
    for (const slug of SLUGS) {
      report.landings[slug] = {};
      for (const [w, h] of [[390, 844], [360, 800]]) {
        const key = `${w}x${h}`;

        // 1) ANTES (production)
        const ctxOld = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        const pageOld = await ctxOld.newPage();
        await pageOld.goto(`${PROD_BASE}/${slug}`, { waitUntil: 'networkidle', timeout: 45000 });
        await waitSettle(pageOld);
        await pageOld.screenshot({ path: path.join(OUT_DIR, `ANTES_${slug}_${key}.png`), fullPage: false });
        await ctxOld.close();

        // 2) DESPUES (preview feat/perf-26dic)
        const ctxNew = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
        const pageNew = await ctxNew.newPage();
        const cdnRequests = [];
        let compiledCssStatus = null;
        let heroPreloadUrl = null;
        let heroPreloadBytes = null;

        // Abort funnel beacons so zero audit traffic pollutes production Neon
        await pageNew.route('**/api/customer-actions*', async (route) => {
          const req = route.request();
          if (req.method() === 'POST' && (req.postData() || '').includes('track_funnel')) {
            await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true,"audit":true}' });
          } else {
            await route.continue();
          }
        });

        pageNew.on('request', req => {
          if (req.url().includes('cdn.tailwindcss.com')) cdnRequests.push(req.url());
        });
        pageNew.on('response', async res => {
          if (res.url().includes('tailwind-compiled.min.css')) compiledCssStatus = res.status();
        });

        const navRes = await pageNew.goto(`${PREVIEW_BASE}/${slug}`, { waitUntil: 'networkidle', timeout: 45000 });
        const status = navRes ? navRes.status() : 0;
        await waitSettle(pageNew);
        await pageNew.screenshot({ path: path.join(OUT_DIR, `DESPUES_${slug}_${key}.png`), fullPage: false });

        const metrics = await pageNew.evaluate(() => {
          const rectOf = (el) => {
            if (!el) return null;
            const r = el.getBoundingClientRect();
            return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom) };
          };
          const banner = document.getElementById('kvConsentBanner');
          const sticky = document.getElementById('stickyMobileBar');
          const video = document.getElementById('heroProductVideo');
          const rightImg = document.querySelector('#kivHeroVisual a img');
          const trust = document.getElementById('kivHeroTrustBlock');
          const waInline = document.querySelector('#kivHeroTrustBlock a[href*="wa.me/34623550119"]');
          const preload = document.querySelector('link[rel="preload"][as="image"]');
          const sub = document.querySelector('.kiv-card .text-emerald-800.truncate');
          return {
            horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth,
            hasIaLabel: /Presentaci[oó]n ilustrativa \(IA\)/i.test(document.body.innerText || ''),
            preloadHref: preload ? preload.getAttribute('href') : null,
            subLabelText: sub ? sub.textContent.trim() : null,
            subLabelTruncated: sub ? (sub.scrollWidth > sub.clientWidth + 1) : false,
            heroVideoDeferred: !!(video && video.querySelector('source[data-src]')),
            bannerRect: rectOf(banner),
            stickyRect: rectOf(sticky),
            videoRect: rectOf(video),
            rightImgRect: rectOf(rightImg),
            trustRect: rectOf(trust),
            waInlineRect: rectOf(waInline),
            waInlineVisible: waInline ? parseFloat(getComputedStyle(waInline).opacity || '1') > 0 && getComputedStyle(waInline).visibility !== 'hidden' : false
          };
        });

        heroPreloadUrl = metrics.preloadHref ? `${PREVIEW_BASE}${metrics.preloadHref}` : null;
        if (heroPreloadUrl) {
          const hr = await fetch(heroPreloadUrl);
          if (hr.ok) heroPreloadBytes = (await hr.arrayBuffer()).byteLength;
        }

        // Assertions
        if (status !== 200) failures.push(`${slug}@${key}: HTTP ${status}`);
        if (cdnRequests.length > 0) failures.push(`${slug}@${key}: still requested cdn.tailwindcss.com`);
        if (compiledCssStatus !== 200) failures.push(`${slug}@${key}: tailwind-compiled.min.css status=${compiledCssStatus}`);
        if (!metrics.preloadHref || !metrics.preloadHref.endsWith('.webp')) failures.push(`${slug}@${key}: hero preload is not .webp (${metrics.preloadHref})`);
        if (heroPreloadBytes == null || heroPreloadBytes >= 81920) failures.push(`${slug}@${key}: hero preload bytes=${heroPreloadBytes} (expected < 81920)`);
        if (metrics.hasIaLabel) failures.push(`${slug}@${key}: IA caption still visible`);
        if (metrics.subLabelTruncated) failures.push(`${slug}@${key}: sub-label truncated ("${metrics.subLabelText}")`);
        if (metrics.horizontalOverflow > 2) failures.push(`${slug}@${key}: horizontalOverflow=${metrics.horizontalOverflow}px`);

        const bannerTop = metrics.bannerRect ? metrics.bannerRect.y : h;
        if (!metrics.videoRect || metrics.videoRect.height < 130 || metrics.videoRect.y < 50 || metrics.videoRect.bottom > bannerTop + 2) {
          failures.push(`${slug}@${key}: hero video not cleanly visible above banner (${JSON.stringify(metrics.videoRect)} vs bannerTop=${bannerTop})`);
        }
        if (!metrics.rightImgRect || metrics.rightImgRect.height < 100 || metrics.rightImgRect.bottom > bannerTop + 2) {
          failures.push(`${slug}@${key}: hero product photo not cleanly visible above banner (${JSON.stringify(metrics.rightImgRect)} vs bannerTop=${bannerTop})`);
        }
        if (!metrics.trustRect || metrics.trustRect.bottom > bannerTop + 2 || intersect(metrics.trustRect, metrics.bannerRect)) {
          failures.push(`${slug}@${key}: #kivHeroTrustBlock overlaps or falls under cookie banner (${JSON.stringify(metrics.trustRect)} vs bannerTop=${bannerTop})`);
        }
        if (!metrics.waInlineRect || !metrics.waInlineVisible || metrics.waInlineRect.bottom > bannerTop + 2) {
          failures.push(`${slug}@${key}: Elisabet WhatsApp inline link not visible above cookie banner`);
        }

        // Capture checkout scrolled view once at 390x844
        if (w === 390) {
          await pageNew.click('#kvConsentAccept').catch(() => {});
          await pageNew.waitForTimeout(400);
          await pageNew.evaluate(() => {
            const t = document.getElementById('pedido-cod');
            if (t) t.scrollIntoView({ behavior: 'instant', block: 'start' });
          });
          await pageNew.waitForTimeout(500);
          await pageNew.screenshot({ path: path.join(OUT_DIR, `DESPUES_${slug}_390x844_checkout.png`), fullPage: false });
        }

        await ctxNew.close();
        report.landings[slug][key] = { status, compiledCssStatus, cdnRequestsCount: cdnRequests.length, heroPreloadBytes, ...metrics };
      }
    }

    // 3) Desktop 1440x900 check on /bolsas and /espejo
    for (const slug of ['bolsas', 'espejo']) {
      const ctxD = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const pageD = await ctxD.newPage();
      await pageD.route('**/api/customer-actions*', async (route) => {
        if (route.request().method() === 'POST' && (route.request().postData() || '').includes('track_funnel')) {
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
        } else {
          await route.continue();
        }
      });
      await pageD.goto(`${PREVIEW_BASE}/${slug}`, { waitUntil: 'networkidle', timeout: 45000 });
      await waitSettle(pageD);
      const dm = await pageD.evaluate(() => {
        const v = document.getElementById('heroProductVideo');
        const sb = document.getElementById('stickyMobileBar');
        return {
          videoHeight: v ? Math.round(v.getBoundingClientRect().height) : 0,
          stickyVisible: sb ? (getComputedStyle(sb).display !== 'none' && sb.getBoundingClientRect().height > 0) : false,
          horizontalOverflow: document.documentElement.scrollWidth - window.innerWidth
        };
      });
      if (dm.videoHeight < 450) failures.push(`desktop ${slug}: heroProductVideo height=${dm.videoHeight} (expected >= 450)`);
      if (dm.stickyVisible) failures.push(`desktop ${slug}: #stickyMobileBar visible on desktop`);
      if (dm.horizontalOverflow > 2) failures.push(`desktop ${slug}: horizontalOverflow=${dm.horizontalOverflow}px`);
      await pageD.screenshot({ path: path.join(OUT_DIR, `DESPUES_${slug}_1440x900.png`), fullPage: false });
      report.desktop[slug] = dm;
      await ctxD.close();
    }

    // 4) Functional checkout friction test on /espejo (390x844, intercepted beacons)
    const ctxF = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const pageF = await ctxF.newPage();
    const capturedBeacons = [];
    await pageF.route('**/api/customer-actions*', async (route) => {
      const req = route.request();
      if (req.method() === 'POST') {
        const pd = req.postData() || '';
        if (pd.includes('track_funnel')) {
          try { capturedBeacons.push(JSON.parse(pd)); } catch (_) {}
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{"success":true}' });
          return;
        }
      }
      await route.continue();
    });
    await pageF.goto(`${PREVIEW_BASE}/espejo`, { waitUntil: 'networkidle', timeout: 45000 });
    await pageF.waitForTimeout(800);
    await pageF.click('#kvConsentAccept').catch(() => {});
    await pageF.waitForTimeout(300);

    const submitDisabledOnLoad = await pageF.$eval('#codSubmitBtn', el => el.disabled);
    const verOfertaCount = await pageF.$$eval('#pedido-cod a', els => els.filter(a => /Ver oferta/i.test(a.textContent || '')).length);
    const bumpBreakdownHiddenUnchecked = await pageF.$eval('#codBumpBreakdown', el => el.classList.contains('hidden'));
    await pageF.click('#codBumpCheckbox');
    await pageF.waitForTimeout(150);
    const bumpTextChecked = await pageF.$eval('#codBumpBreakdown', el => ({
      hidden: el.classList.contains('hidden'),
      text: el.textContent.trim()
    }));

    // Focus #codName without typing -> must NOT fire form_start
    await pageF.focus('#codName');
    await pageF.waitForTimeout(400);
    const formStartsAfterFocusOnly = capturedBeacons.filter(b => b.step === 'form_start').length;

    // Click submit with empty fields -> must fire CLIENT_VALIDATION + show #codName_inlineErr
    await pageF.click('#codSubmitBtn');
    await pageF.waitForTimeout(400);
    const clientValidationBeacons = capturedBeacons.filter(b => b.step === 'checkout_err' && b.error_code === 'CLIENT_VALIDATION');
    const codNameErrVisible = await pageF.$eval('#codName_inlineErr', el => !el.classList.contains('hidden'));

    // Type '280' into #codZip -> must fire 1 form_start AND autofill Madrid
    await pageF.fill('#codZip', '280');
    await pageF.waitForTimeout(400);
    const provinceAfter280 = await pageF.$eval('#codProvince', el => el.value);
    const formStartsAfterTyping = capturedBeacons.filter(b => b.step === 'form_start').length;
    await ctxF.close();

    report.checkoutFrictionTest = {
      submitDisabledOnLoad,
      verOfertaCount,
      bumpBreakdownHiddenUnchecked,
      bumpTextChecked,
      formStartsAfterFocusOnly,
      clientValidationCount: clientValidationBeacons.length,
      codNameErrVisible,
      provinceAfter280,
      formStartsAfterTyping
    };

    if (submitDisabledOnLoad !== false) failures.push('checkout: #codSubmitBtn is disabled on load');
    if (verOfertaCount !== 0) failures.push(`checkout: found ${verOfertaCount} "Ver oferta" links inside #pedido-cod`);
    if (bumpBreakdownHiddenUnchecked !== true) failures.push('checkout: #codBumpBreakdown visible before checking bump');
    if (bumpTextChecked.hidden !== false || /almacén|segundo pedido vinculado/i.test(bumpTextChecked.text)) {
      failures.push(`checkout: #codBumpBreakdown invalid after checking: ${JSON.stringify(bumpTextChecked)}`);
    }
    if (formStartsAfterFocusOnly !== 0) failures.push(`checkout: form_start fired on focus-only (${formStartsAfterFocusOnly})`);
    if (clientValidationBeacons.length < 1) failures.push('checkout: CLIENT_VALIDATION not logged on empty submit');
    if (!codNameErrVisible) failures.push('checkout: #codName_inlineErr not shown on empty submit');
    if (provinceAfter280 !== 'Madrid') failures.push(`checkout: #codProvince did not autofill Madrid from "280" (got "${provinceAfter280}")`);
    if (formStartsAfterTyping !== 1) failures.push(`checkout: expected 1 form_start after typing, got ${formStartsAfterTyping}`);
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'conversion_audit_26dic.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    failures_count: failures.length,
    failures,
    checkoutFrictionTest: report.checkoutFrictionTest,
    desktop: report.desktop
  }, null, 2));
  if (failures.length > 0) process.exit(1);
}

main().catch(e => {
  console.error('AUDIT_26DIC_ERR:', e);
  process.exit(1);
});
