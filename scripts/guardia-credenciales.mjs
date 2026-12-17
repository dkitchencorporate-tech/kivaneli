/**
 * Secret leak scanner for Kivaneli (public repository).
 * Scans git-tracked and non-ignored files before push/deploy and exits with code 1 on findings.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const SKIP_DIRS = new Set(['.git', 'node_modules', 'Doc operativos', '.agents', '.vercel', 'extracted_frames']);
const TEXT_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.html', '.json', '.yml', '.yaml', '.css', '.md', '.xml', '.svg']);
const ALLOWLIST_FILES = new Set(['scripts/guardia-credenciales.mjs']);

export const SECRET_PATTERNS = [
  { name: 'Vercel Access Token', re: /\bvcp_[A-Za-z0-9]{20,}\b/ },
  { name: 'GitHub Token', re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'GitHub Fine-Grained PAT', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
  { name: 'Stripe Secret Key', re: /\bsk_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { name: 'Stripe Webhook Secret', re: /\bwhsec_[A-Za-z0-9]{16,}\b/ },
  { name: 'Resend API Key', re: /\bre_[A-Za-z0-9]{20,}\b/ },
  { name: 'Vercel Blob Token', re: /\bvercel_blob_rw_[A-Za-z0-9_-]{16,}\b/ },
  { name: 'Postgres Connection String', re: /postgres(?:ql)?:\/\/[^:\s'"`]+:[^@\s'"`]+@/i },
  { name: 'Hardcoded JWT Token', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: 'Hardcoded Secret Assignment', re: /\b(?:ADMIN_PASSWORD|DROPEA_API_TOKEN|DROPEA_HMAC_SECRET|ADMIN_JWT_SECRET|STRIPE_SECRET_KEY|SMTP_PASS)\s*[:=]\s*['"`][^'"`\r\n]{8,}['"`]/ }
];

function isScannableFile(relPath) {
  const normalized = relPath.replace(/\\/g, '/');
  const firstSegment = normalized.split('/')[0];
  if (SKIP_DIRS.has(firstSegment) || SKIP_DIRS.has(normalized)) return false;
  if (ALLOWLIST_FILES.has(normalized)) return false;
  const base = path.basename(normalized);
  const ext = path.extname(base).toLowerCase();
  if (!TEXT_EXTS.has(ext) && base !== '.gitignore') return false;
  return true;
}

export function collectFiles(dir = ROOT, relBase = '') {
  if (!relBase) {
    try {
      const out = execFileSync(
        'git',
        ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
        { cwd: ROOT, encoding: 'utf8' }
      );
      const list = out.split('\0').filter(Boolean).map(rel => rel.replace(/\\/g, '/'));
      if (list.length > 0) {
        return list
          .filter(isScannableFile)
          .map(rel => ({ full: path.join(ROOT, rel), rel }))
          .filter(item => fs.existsSync(item.full) && fs.statSync(item.full).isFile());
      }
    } catch {}
  }

  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name) || SKIP_DIRS.has(rel)) continue;
      results.push(...collectFiles(full, rel));
    } else if (entry.isFile()) {
      if (!isScannableFile(rel)) continue;
      results.push({ full, rel });
    }
  }
  return results;
}

export function scanText(text, relPath, allowDummyHash = false) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, idx) => {
    if (allowDummyHash && line.includes('DUMMY_BCRYPT_HASH')) return;
    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(line)) {
        findings.push(`${relPath}:${idx + 1} [${pat.name}]`);
      }
    }
  });
  return findings;
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const files = collectFiles(ROOT);
  const allFindings = [];
  for (const f of files) {
    if (ALLOWLIST_FILES.has(f.rel)) continue;
    const content = fs.readFileSync(f.full, 'utf8');
    allFindings.push(...scanText(content, f.rel, f.rel === 'lib/_auth.js'));
  }

  if (allFindings.length > 0) {
    console.error('Guardia de credenciales: posibles secretos detectados:');
    for (const item of allFindings) console.error('  - ' + item);
    process.exit(1);
  }
  console.log(`Guardia de credenciales OK (${files.length} archivos revisados, 0 fugas).`);
}
