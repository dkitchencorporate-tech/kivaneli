import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('/tmp/pw-audit/node_modules/playwright');

const BASE_URL = process.env.AUDIT_BASE_URL || 'https://kivaneli-git-feat-auditoria-muse-21dic-architect-project.vercel.app';
const OUT_DIR = process.env.AUDIT_OUT_DIR || '/tmp/audit-out';
const TRACK_RE = /connect\.facebook\.net|facebook\.com\/tr|googletagmanager\.com|google-analytics\.com|analytics\.tiktok\.com/i;
const EXPECTED_PIXEL_ID = '1420543999945424';

fs.mkdirSync(OUT_DIR, { recursive: true });

function boxesIntersect(a, b) {
  if (!a || !b) return false;
  const overlapX = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const overlapY = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return overlapX > 1 && overlapY > 1;
}

async function checkOverlaps(page) {
  return await page.evaluate(() => {
    const ids = ['stickyMobileBar', 'kvConsentBanner', 'kivSupportBtn', 'kivWhatsappBtn'];
    const info = {};
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) { info[id] = { exists: false, visible: false, rect: null }; continue; }
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0 && r.width > 0 && r.height > 0;
      info[id] = {
        exists: true,
        visible,
        rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom) }
      };
    }
    return info;
  });
}

function findOverlaps(layerInfo) {
  const keys = Object.keys(layerInfo).filter(k => layerInfo[k].visible && layerInfo[k].rect);
  const overlaps = [];
  for (let i = 0; i < keys.length; i++) {
    for (let j = i + 1; j < keys.length; j++) {
      const a = keys[i];
      const b = keys[j];
      if (boxesIntersect(layerInfo[a].rect, layerInfo[b].rect)) {
        overlaps.push(`${a} <-> ${b}`);
      }
    }
  }
  return overlaps;
}

async function triggerRevealSections(page) {
  await page.evaluate(async () => {
    const step = 420;
    const total = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);
    for (let y = 0; y <= total; y += step) {
      window.scrollTo(0, y);
      await new Promise(r => setTimeout(r, 80));
    }
    window.scrollTo(0, total);
    await new Promise(r => setTimeout(r, 150));
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(500);
  await page.evaluate(() => window.kivaneliConsent && window.kivaneliConsent.syncLayout && window.kivaneliConsent.syncLayout());
  await page.waitForTimeout(300);
}

async function inspectLanding(browser, route, width, height, capturePrefix = null) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 2,
    isMobile: width < 768,
    hasTouch: width < 768
  });
  const page = await context.newPage();
  const res = await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle', timeout: 45000 });
  const status = res ? res.status() : 0;
  await page.waitForTimeout(1500);

  // Ensure CSS vars synced
  await page.evaluate(() => window.kivaneliConsent && window.kivaneliConsent.syncLayout && window.kivaneliConsent.syncLayout());
  await page.waitForTimeout(300);

  const layersFirstVisit = await checkOverlaps(page);
  const overlapsFirstVisit = width < 768 ? findOverlaps(layersFirstVisit) : [];

  const metaAndCss = await page.evaluate(() => {
    const vp = (document.querySelector('meta[name="viewport"]') || {}).content || '';
    const pedido = document.getElementById('pedido-cod');
    const pedidoScrollMargin = pedido ? getComputedStyle(pedido).scrollMarginTop : null;
    let hasSafeAreaRule = false;
    for (const sheet of document.styleSheets) {
      try {
        for (const rule of sheet.cssRules || []) {
          if (rule.cssText && rule.cssText.includes('stickyMobileBar') && rule.cssText.includes('safe-area-inset-bottom')) {
            hasSafeAreaRule = true;
          }
        }
      } catch (_) {}
    }
    const formIds = ['codName', 'codPhone', 'codAddress', 'codZip', 'codCity', 'codProvince', 'codEmail'];
    const checkoutInputs = formIds.map(id => {
      const el = document.getElementById(id);
      return { id, fontSize: el ? getComputedStyle(el).fontSize : null };
    });
    const supportInputs = ['kivSupName', 'kivSupEmail', 'kivSupMessage'].map(id => {
      const el = document.getElementById(id);
      return { id, fontSize: el ? getComputedStyle(el).fontSize : null };
    });
    const horizontalOverflow = document.documentElement.scrollWidth - window.innerWidth;
    return { vp, pedidoScrollMargin, hasSafeAreaRule, checkoutInputs, supportInputs, horizontalOverflow };
  });

  if (capturePrefix) {
    // 1. First visit viewport (cabecera, galería, banner cookies, barra CTA, flotantes)
    await page.screenshot({ path: path.join(OUT_DIR, `${capturePrefix}_1_primera_visita_viewport.png`), fullPage: false });
    // Trigger all .reveal sections before full-page screenshots
    await triggerRevealSections(page);
    // 2. Full page first visit (before accepting cookies)
    await page.screenshot({ path: path.join(OUT_DIR, `${capturePrefix}_2_landing_completa_primera_visita.png`), fullPage: true });

    // 3. Click Aceptar cookies, capture full page clean + scrolled form/recomendados
    const acceptBtn = await page.$('#kvConsentAccept');
    if (acceptBtn) await acceptBtn.click();
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      if (window.kivaneliConsent && window.kivaneliConsent.syncLayout) window.kivaneliConsent.syncLayout();
    });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT_DIR, `${capturePrefix}_5_viewport_tras_aceptar_flotantes.png`), fullPage: false });
    const layersAfterAccept = await checkOverlaps(page);
    metaAndCss.layersAfterAccept = layersAfterAccept;
    metaAndCss.overlapsAfterAccept = width < 768 ? findOverlaps(layersAfterAccept) : [];
    await page.screenshot({ path: path.join(OUT_DIR, `${capturePrefix}_3_landing_completa_tras_aceptar.png`), fullPage: true });

    // 4. Scroll to #pedido-cod (recomendados + formulario + bump)
    await page.evaluate(() => {
      const target = document.getElementById('pedido-cod');
      if (target) target.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    await page.waitForTimeout(600);
    await page.screenshot({ path: path.join(OUT_DIR, `${capturePrefix}_4_formulario_recomendados_bump.png`), fullPage: false });

    // Verify anchor #pedido-cod, bump box placement outside dark total bar flex row, and auto-hidden floating buttons
    const formChecks = await page.evaluate(() => {
      const t = document.getElementById('pedido-cod');
      const cb = document.getElementById('codBumpCheckbox');
      const sup = document.getElementById('kivSupportBtn');
      const wa = document.getElementById('kivWhatsappBtn');
      return {
        anchorTopAfterScroll: t ? Math.round(t.getBoundingClientRect().top) : null,
        bumpExists: !!cb,
        bumpOutsideDarkTotalBar: cb ? !cb.closest('.flex.items-center.justify-between') : null,
        supportHiddenAtForm: sup ? sup.classList.contains('kiv-obstructed') : null,
        whatsappHiddenAtForm: wa ? wa.classList.contains('kiv-obstructed') : null
      };
    });
    Object.assign(metaAndCss, formChecks);
  }

  await context.close();
  return { route, viewport: `${width}x${height}`, status, layersFirstVisit, overlapsFirstVisit, ...metaAndCss };
}

async function auditPixelNetworkConsent(browser) {
  const result = {
    step1_clean_before_click: [],
    step1_pixel_log: [],
    step2_after_reject_and_reload: [],
    step2_pixel_log: [],
    step2_consent_state: null,
    step3_clean_before_accept: [],
    step3_after_accept_requests: [],
    step3_fbevents_status: null,
    step3_signals_status: null,
    step3_tr_events: [],
    step3_tr_raw: [],
    metaHeadlessBotFiltered: false,
    step3_console_errors: [],
    step3_csp_violations: [],
    step3_request_failed: [],
    step3_fbq_info: null,
    step3_manual_reload_tr_events: []
  };

  // Context A: Clean -> wait -> Reject -> reload
  const ctxA = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pageA = await ctxA.newPage();
  let phaseA = 'clean';
  pageA.on('request', req => {
    const url = req.url();
    if (TRACK_RE.test(url)) {
      if (phaseA === 'clean') result.step1_clean_before_click.push(url);
      else result.step2_after_reject_and_reload.push(url);
    }
  });
  await pageA.goto(`${BASE_URL}/bolsas`, { waitUntil: 'networkidle', timeout: 45000 });
  await pageA.waitForTimeout(3500);
  result.step1_pixel_log = await pageA.evaluate(() => window.__kivPixelLog || []);

  phaseA = 'rejected';
  await pageA.click('#kvConsentReject');
  await pageA.waitForTimeout(2500);
  await pageA.reload({ waitUntil: 'networkidle', timeout: 45000 });
  await pageA.waitForTimeout(2500);
  result.step2_pixel_log = await pageA.evaluate(() => window.__kivPixelLog || []);
  result.step2_consent_state = await pageA.evaluate(() => window.kivaneliConsent ? window.kivaneliConsent.get() : null);
  await ctxA.close();

  // Context B: Brand-new clean -> verify 0 -> click Accept -> check fbevents.js + PageView + ViewContent
  const ctxB = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const pageB = await ctxB.newPage();
  await pageB.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({ directive: e.violatedDirective, blockedURI: e.blockedURI, sourceFile: e.sourceFile });
    });
  });

  let phaseB = 'before_accept';
  pageB.on('console', msg => {
    if (msg.type() === 'error' || msg.type() === 'warning') {
      const t = msg.text();
      if (/fbq|pixel|facebook|csp|security|consent|cors|blocked|refused|network/i.test(t) || msg.type() === 'error') {
        result.step3_console_errors.push(`[${msg.type()}] ${t.slice(0, 300)}`);
      }
    }
  });
  pageB.on('requestfailed', req => {
    result.step3_request_failed.push({ url: req.url().slice(0, 200), err: req.failure() && req.failure().errorText });
  });
  pageB.on('request', req => {
    const url = req.url();
    if (TRACK_RE.test(url)) {
      if (phaseB === 'before_accept') result.step3_clean_before_accept.push(url);
      else if (phaseB === 'after_accept') {
        result.step3_after_accept_requests.push(`${req.method()} ${url.slice(0, 320)}`);
        if (/connect\.facebook\.net\/+log\/error/i.test(url)) {
          let decoded = url;
          try { decoded = decodeURIComponent(url); } catch (_) {}
          if (decoded.includes('Bot traffic detected and blocked') && decoded.includes(EXPECTED_PIXEL_ID)) {
            result.metaHeadlessBotFiltered = true;
          }
        }
        if (url.includes('facebook.com/tr')) {
          const pd = req.postData() || '';
          result.step3_tr_raw.push({ method: req.method(), url: url.slice(0, 260), postData: pd.slice(0, 260) });
          try {
            const u = new URL(url);
            const id = u.searchParams.get('id');
            const ev = u.searchParams.get('ev');
            if (id || ev) result.step3_tr_events.push({ id, ev });
            else if (pd) {
              const p = new URLSearchParams(pd);
              result.step3_tr_events.push({ id: p.get('id'), ev: p.get('ev') });
            }
          } catch (_) {}
        }
      } else if (phaseB === 'after_reload') {
        if (url.includes('facebook.com/tr')) {
          try {
            const u = new URL(url);
            result.step3_manual_reload_tr_events.push({ id: u.searchParams.get('id'), ev: u.searchParams.get('ev') });
          } catch (_) {}
        }
      }
    }
  });
  pageB.on('response', res => {
    if (res.url().includes('connect.facebook.net') && res.url().includes('fbevents.js')) {
      result.step3_fbevents_status = res.status();
    }
    if (res.url().includes('connect.facebook.net/signals/config')) {
      result.step3_signals_status = res.status();
    }
  });

  await pageB.goto(`${BASE_URL}/bolsas`, { waitUntil: 'networkidle', timeout: 45000 });
  await pageB.waitForTimeout(2500);
  phaseB = 'after_accept';
  await pageB.click('#kvConsentAccept');
  await pageB.waitForTimeout(8000);
  result.step3_csp_violations = await pageB.evaluate(() => window.__cspViolations || []);
  result.step3_fbq_info = await pageB.evaluate(() => ({
    hasFbq: typeof window.fbq,
    fbqLoaded: !!(window.fbq && window.fbq.loaded),
    queueLen: window.fbq && Array.isArray(window.fbq.queue) ? window.fbq.queue.length : null,
    kivPixelLog: window.__kivPixelLog || [],
    consent: window.kivaneliConsent ? window.kivaneliConsent.get() : null,
    cookieNames: document.cookie ? document.cookie.split(';').map(c => c.split('=')[0].trim()) : []
  }));

  // Also test reload with marketing=true persisted
  phaseB = 'after_reload';
  await pageB.reload({ waitUntil: 'networkidle', timeout: 45000 });
  await pageB.waitForTimeout(4500);
  await ctxB.close();

  return result;
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const failures = [];
  const report = {
    baseUrl: BASE_URL,
    timestamp: new Date().toISOString(),
    bolsas390: null,
    bolsas360: null,
    otherLandings360: [],
    desktop1440: null,
    pixelNetworkAudit: null,
    failures
  };

  try {
    report.bolsas390 = await inspectLanding(browser, '/bolsas', 390, 844, '390x844');
    report.bolsas360 = await inspectLanding(browser, '/bolsas', 360, 800, '360x800');

    for (const r of ['/cepillo', '/perchas', '/espejo', '/organizador', '/limpiador']) {
      report.otherLandings360.push(await inspectLanding(browser, r, 360, 800, null));
    }

    report.desktop1440 = await inspectLanding(browser, '/bolsas', 1440, 900, null);
    report.pixelNetworkAudit = await auditPixelNetworkConsent(browser);
  } finally {
    await browser.close();
  }

  // Validate assertions
  const mobileChecks = [report.bolsas390, report.bolsas360, ...report.otherLandings360];
  for (const m of mobileChecks) {
    if (m.status !== 200) failures.push(`${m.route}@${m.viewport}: HTTP ${m.status}`);
    if (!m.vp.includes('viewport-fit=cover')) failures.push(`${m.route}@${m.viewport}: missing viewport-fit=cover`);
    if (m.pedidoScrollMargin !== '96px') failures.push(`${m.route}@${m.viewport}: #pedido-cod scrollMarginTop=${m.pedidoScrollMargin} (expected 96px)`);
    if (!m.hasSafeAreaRule) failures.push(`${m.route}@${m.viewport}: missing safe-area-inset-bottom rule for #stickyMobileBar`);
    for (const inp of [...m.checkoutInputs, ...m.supportInputs]) {
      if (inp.fontSize !== '16px') failures.push(`${m.route}@${m.viewport}: #${inp.id} fontSize=${inp.fontSize} (expected 16px)`);
    }
    if (m.overlapsFirstVisit.length > 0) {
      failures.push(`${m.route}@${m.viewport}: overlaps on first visit: ${m.overlapsFirstVisit.join(', ')}`);
    }
    if (m.horizontalOverflow > 2) {
      failures.push(`${m.route}@${m.viewport}: horizontal overflow=${m.horizontalOverflow}px`);
    }
  }

  for (const captured of [report.bolsas390, report.bolsas360]) {
    if (Array.isArray(captured.overlapsAfterAccept) && captured.overlapsAfterAccept.length > 0) {
      failures.push(`${captured.route}@${captured.viewport}: overlaps after Accept: ${captured.overlapsAfterAccept.join(', ')}`);
    }
    if (captured.bumpExists && captured.bumpOutsideDarkTotalBar !== true) {
      failures.push(`${captured.route}@${captured.viewport}: #codBumpCheckbox is inside dark total bar flex row`);
    }
    if (captured.supportHiddenAtForm === false) {
      failures.push(`${captured.route}@${captured.viewport}: #kivSupportBtn did not hide at #pedido-cod`);
    }
    if (captured.whatsappHiddenAtForm === false) {
      failures.push(`${captured.route}@${captured.viewport}: #kivWhatsappBtn did not hide at #pedido-cod`);
    }
  }

  if (report.desktop1440) {
    const deskSticky = report.desktop1440.layersFirstVisit.stickyMobileBar;
    if (deskSticky && deskSticky.visible) failures.push('bolsas@1440x900: #stickyMobileBar should be hidden on desktop');
    const codNameDesk = report.desktop1440.checkoutInputs.find(x => x.id === 'codName');
    if (codNameDesk && codNameDesk.fontSize !== '14px') failures.push(`bolsas@1440x900: #codName fontSize=${codNameDesk.fontSize} (expected 14px)`);
  }

  const px = report.pixelNetworkAudit;
  const pixelLog = (px.step3_fbq_info && px.step3_fbq_info.kivPixelLog) || [];
  const cookieNames = (px.step3_fbq_info && px.step3_fbq_info.cookieNames) || [];
  if (px.step1_clean_before_click.length !== 0) failures.push(`Pixel fired BEFORE consent: ${px.step1_clean_before_click.join(', ')}`);
  if ((px.step1_pixel_log || []).length !== 0) failures.push(`Pixel log non-empty BEFORE consent: ${JSON.stringify(px.step1_pixel_log)}`);
  if (px.step2_after_reject_and_reload.length !== 0) failures.push(`Pixel fired AFTER Reject: ${px.step2_after_reject_and_reload.join(', ')}`);
  if ((px.step2_pixel_log || []).length !== 0) failures.push(`Pixel log non-empty AFTER Reject: ${JSON.stringify(px.step2_pixel_log)}`);
  if (!px.step2_consent_state || px.step2_consent_state.marketing !== false) failures.push('Reject did not persist marketing=false');
  if (px.step3_clean_before_accept.length !== 0) failures.push(`Pixel fired in Context B before Accept: ${px.step3_clean_before_accept.join(', ')}`);
  if (px.step3_fbevents_status !== 200) failures.push(`fbevents.js status=${px.step3_fbevents_status} (expected 200)`);
  if (px.step3_signals_status !== 200) failures.push(`signals/config status=${px.step3_signals_status} (expected 200)`);
  if (!px.step3_fbq_info || px.step3_fbq_info.fbqLoaded !== true) failures.push('window.fbq.loaded is not true after Accept');
  if (!px.step3_fbq_info || px.step3_fbq_info.queueLen !== 0) failures.push(`window.fbq.queue.length=${px.step3_fbq_info && px.step3_fbq_info.queueLen} (expected 0)`);
  if (!cookieNames.includes('_fbp')) failures.push('Missing first-party _fbp cookie after Accept');
  const pvCount = pixelLog.filter(e => e.pixelId === EXPECTED_PIXEL_ID && e.event === 'PageView').length;
  const vcCount = pixelLog.filter(e => e.pixelId === EXPECTED_PIXEL_ID && e.event === 'ViewContent').length;
  if (pvCount !== 1) failures.push(`Expected PageView count=1 for ${EXPECTED_PIXEL_ID} in __kivPixelLog, got ${pvCount}`);
  if (vcCount !== 1) failures.push(`Expected ViewContent count=1 for ${EXPECTED_PIXEL_ID} in __kivPixelLog, got ${vcCount}`);
  const trFired = px.step3_tr_events.some(e => e.id === EXPECTED_PIXEL_ID && e.ev === 'PageView')
    && px.step3_tr_events.some(e => e.id === EXPECTED_PIXEL_ID && e.ev === 'ViewContent');

  fs.writeFileSync(path.join(OUT_DIR, 'audit_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    failures_count: failures.length,
    failures,
    pixel_fbevents_status: px.step3_fbevents_status,
    pixel_signals_status: px.step3_signals_status,
    pixel_pv_count: pvCount,
    pixel_vc_count: vcCount,
    pixel_log: pixelLog,
    pixel_tr_fired: trFired,
    pixel_tr_events: px.step3_tr_events,
    cookie_names: cookieNames,
    meta_headless_bot_filtered: px.metaHeadlessBotFiltered
  }, null, 2));

  if (failures.length > 0) {
    process.exit(1);
  }
}

main().catch(e => {
  console.error('AUDIT SCRIPT ERR:', e);
  process.exit(1);
});
