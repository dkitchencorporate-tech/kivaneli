import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const OUT_DIR = process.env.AUDIT_OUT_DIR || '/tmp/audit-26dic-out';
const PROD = process.env.PROD_BASE_URL || 'https://kivaneli.es';
const PREV = process.env.PREVIEW_BASE_URL || 'https://kivaneli-git-feat-perf-26dic-architect-project.vercel.app';
const SLUGS = ['espejo', 'cepillo', 'bolsas', 'perchas', 'organizador', 'limpiador'];
const LH = '/tmp/pw-26dic/node_modules/.bin/lighthouse';

function runLh(url, outFile) {
  execFileSync(LH, [
    url,
    '--only-categories=performance',
    '--form-factor=mobile',
    '--screenEmulation.mobile',
    '--screenEmulation.width=390',
    '--screenEmulation.height=844',
    '--chrome-flags=--headless=new --no-sandbox --disable-dev-shm-usage',
    '--output=json',
    `--output-path=${outFile}`,
    '--quiet'
  ], { stdio: 'pipe', timeout: 120000 });
  const j = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  const a = j.audits || {};
  return {
    score: Math.round((j.categories.performance.score || 0) * 100),
    FCP_ms: Math.round((a['first-contentful-paint'] && a['first-contentful-paint'].numericValue) || 0),
    LCP_ms: Math.round((a['largest-contentful-paint'] && a['largest-contentful-paint'].numericValue) || 0),
    TBT_ms: Math.round((a['total-blocking-time'] && a['total-blocking-time'].numericValue) || 0),
    CLS: Number(((a['cumulative-layout-shift'] && a['cumulative-layout-shift'].numericValue) || 0).toFixed(4)),
    totalByteWeight: Math.round((a['total-byte-weight'] && a['total-byte-weight'].numericValue) || 0)
  };
}

const results = {
  compiledCssBytes: fs.existsSync('assets/css/tailwind-compiled.min.css')
    ? fs.statSync('assets/css/tailwind-compiled.min.css').size
    : null,
  landings: {}
};

for (const slug of SLUGS) {
  try {
    const before = runLh(`${PROD}/${slug}`, `/tmp/lh_before_${slug}.json`);
    const after = runLh(`${PREV}/${slug}`, `/tmp/lh_after_${slug}.json`);
    results.landings[slug] = {
      before,
      after,
      delta_LCP_ms: after.LCP_ms - before.LCP_ms,
      delta_score: after.score - before.score
    };
    console.log(`LH ${slug}:`, JSON.stringify(results.landings[slug]));
  } catch (e) {
    results.landings[slug] = { error: e.message.slice(0, 240) };
    console.error(`LH ERR ${slug}:`, e.message.slice(0, 240));
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, 'lighthouse_before_after.json'), JSON.stringify(results, null, 2));
