import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

const MODE = (process.env.REPORT_MODE || 'daily').trim().toLowerCase();
const DB_URL = process.env.DATABASE_URL || '';
const SMTP_HOST = process.env.SMTP_HOST || 'smtp.serviciodecorreo.es';
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '587', 10);
const SMTP_USER = process.env.SMTP_USER || 'beauty@kivaneli.es';
const SMTP_PASS = process.env.SMTP_PASS || '';
const RECIPIENTS = (process.env.ALERT_RECIPIENTS || 'beauty@kivaneli.es,karc.0194@gmail.com')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const OUT_DIR = process.env.REPORT_OUT_DIR || '/tmp/daily-report';

const ALL_LANDINGS = [
  '/espejo',
  '/cepillo',
  '/bolsas',
  '/perchas',
  '/organizador',
  '/limpiador',
  '/tienda',
  '/belleza'
];

const SLUG_TO_LANDING = {
  'espejo-led-recargable': '/espejo',
  'cepillo-vapor-mascotas': '/cepillo',
  'bolsas-vacio-pack-2': '/bolsas',
  'perchas-ventosa-pack-2': '/perchas',
  'organizador-maquillaje-2-cajones': '/organizador',
  'limpiador-facial-poros-recargable': '/limpiador'
};

if (!DB_URL || !DB_URL.startsWith('postgres')) {
  throw new Error('Missing or invalid DATABASE_URL secret.');
}
if (!SMTP_PASS) {
  throw new Error('Missing SMTP_PASS secret.');
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatEur(n) {
  return Number(n || 0).toFixed(2).replace('.', ',') + ' €';
}

function formatMadrid(date = new Date()) {
  const dayParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
  const clockParts = new Intl.DateTimeFormat('es-ES', {
    timeZone: 'Europe/Madrid',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).format(date);
  return { day: dayParts, clock: clockParts };
}

function neonSql(query, params = []) {
  const u = new URL(DB_URL);
  const body = JSON.stringify({ query, params });
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: u.hostname,
        path: '/sql',
        method: 'POST',
        headers: {
          'Neon-Connection-String': DB_URL,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body)
        },
        timeout: 15000
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(new Error(`Neon SQL HTTP ${res.statusCode}: ${data.slice(0, 220)}`));
          }
          try {
            const parsed = JSON.parse(data);
            resolve(parsed.rows || []);
          } catch (e) {
            reject(new Error(`Neon SQL parse error: ${e.message}`));
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Neon SQL timeout'));
    });
    req.write(body);
    req.end();
  });
}

function readSmtpResponse(sock) {
  return new Promise((resolve, reject) => {
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/).filter(Boolean);
      const last = lines[lines.length - 1] || '';
      if (/^\d{3} /.test(last)) {
        cleanup();
        resolve({ code: parseInt(last.slice(0, 3), 10), text: buf.trim() });
      }
    };
    const onErr = (err) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error(`SMTP connection closed unexpectedly: ${buf.trim()}`));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`SMTP read timeout: ${buf.trim()}`));
    }, 15000);
    function cleanup() {
      clearTimeout(timer);
      sock.off('data', onData);
      sock.off('error', onErr);
      sock.off('close', onClose);
    }
    sock.on('data', onData);
    sock.on('error', onErr);
    sock.on('close', onClose);
  });
}

async function smtpCmd(sock, cmd, expectedCodes) {
  const wait = readSmtpResponse(sock);
  sock.write(cmd + '\r\n');
  const res = await wait;
  if (!expectedCodes.includes(res.code)) {
    throw new Error(`SMTP error (${res.code}) on command: ${res.text.slice(0, 200)}`);
  }
  return res;
}

function encodeMimeHeaderUtf8(str) {
  return `=?UTF-8?B?${Buffer.from(String(str), 'utf8').toString('base64')}?=`;
}

function wrapBase64(b64) {
  return b64.replace(/(.{76})/g, '$1\r\n');
}

async function sendSmtpHtml({ subject, html }) {
  const isImplicitSsl = SMTP_PORT === 465;
  let sock = await new Promise((resolve, reject) => {
    const s = isImplicitSsl
      ? tls.connect({ host: SMTP_HOST, port: SMTP_PORT, servername: SMTP_HOST })
      : net.connect({ host: SMTP_HOST, port: SMTP_PORT });
    const onReady = () => {
      s.off('error', onErr);
      resolve(s);
    };
    const onErr = (e) => {
      s.destroy();
      reject(e);
    };
    s.once(isImplicitSsl ? 'secureConnect' : 'connect', onReady);
    s.once('error', onErr);
  });

  try {
    const greeting = await readSmtpResponse(sock);
    if (greeting.code !== 220) throw new Error(`Bad SMTP greeting: ${greeting.text}`);

    await smtpCmd(sock, 'EHLO kivaneli.es', [250]);

    if (!isImplicitSsl) {
      await smtpCmd(sock, 'STARTTLS', [220]);
      sock = await new Promise((resolve, reject) => {
        const ts = tls.connect({ socket: sock, servername: SMTP_HOST });
        ts.once('secureConnect', () => resolve(ts));
        ts.once('error', reject);
      });
      await smtpCmd(sock, 'EHLO kivaneli.es', [250]);
    }

    await smtpCmd(sock, 'AUTH LOGIN', [334]);
    await smtpCmd(sock, Buffer.from(SMTP_USER, 'utf8').toString('base64'), [334]);
    await smtpCmd(sock, Buffer.from(SMTP_PASS, 'utf8').toString('base64'), [235]);

    await smtpCmd(sock, `MAIL FROM:<${SMTP_USER}>`, [250]);
    for (const rcpt of RECIPIENTS) {
      await smtpCmd(sock, `RCPT TO:<${rcpt}>`, [250, 251]);
    }
    await smtpCmd(sock, 'DATA', [354]);

    const msgId = `<kivaneli-cloud-${Date.now()}-${Math.floor(Math.random() * 1e6)}@kivaneli.es>`;
    const htmlB64 = wrapBase64(Buffer.from(html, 'utf8').toString('base64'));
    const payload = [
      `From: KIVANELI <${SMTP_USER}>`,
      `To: ${RECIPIENTS.join(', ')}`,
      `Subject: ${encodeMimeHeaderUtf8(subject)}`,
      `Date: ${new Date().toUTCString()}`,
      `Message-ID: ${msgId}`,
      'MIME-Version: 1.0',
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      htmlB64,
      ''
    ].join('\r\n');

    const waitData = readSmtpResponse(sock);
    sock.write(payload + '\r\n.\r\n');
    const queued = await waitData;
    if (queued.code !== 250) {
      throw new Error(`SMTP DATA rejected (${queued.code}): ${queued.text}`);
    }
    try {
      await smtpCmd(sock, 'QUIT', [221]);
    } catch (_) {}
    return { msgId, queued: queued.text };
  } finally {
    sock.destroy();
  }
}

function orderToLanding(row) {
  const mainSlug =
    (row.cross_sell_data && row.cross_sell_data.mainSlug) ||
    (Array.isArray(row.cart_items) && row.cart_items[0] && row.cart_items[0].id) ||
    '';
  return SLUG_TO_LANDING[mainSlug] || '/tienda';
}

function utmSummary(utm) {
  if (!utm || typeof utm !== 'object') return 'directo';
  const parts = Object.entries(utm)
    .filter(([, v]) => v != null && String(v).trim() !== '')
    .map(([k, v]) => `${k}=${v}`);
  return parts.length ? parts.join(' · ') : 'directo';
}

async function runWatchCheck() {
  const stateRows = await neonSql(
    "SELECT value FROM site_settings WHERE key = 'funnel_cloud_watcher_state' LIMIT 1"
  );
  const [maxAttemptRow] = await neonSql('SELECT COALESCE(MAX(id), 0)::int AS max_id FROM checkout_attempts');
  const [maxOrderRow] = await neonSql(
    "SELECT COALESCE(MAX(created_at)::text, '1970-01-01T00:00:00Z') AS max_ts FROM orders WHERE shipping_status <> 'CANCELLED'"
  );

  if (!stateRows.length) {
    const initState = {
      last_attempt_id: Number(maxAttemptRow.max_id || 0),
      last_order_created_at: String(maxOrderRow.max_ts || new Date().toISOString()),
      updated_at: new Date().toISOString()
    };
    await neonSql(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES ('funnel_cloud_watcher_state', $1::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`,
      [JSON.stringify(initState)]
    );
    console.log('WATCH_INITIALIZED:', JSON.stringify(initState));
    return { initialized: true, newAttempts: 0 };
  }

  const state = stateRows[0].value || {};
  const lastAttemptId = Number(state.last_attempt_id || 0);
  const lastOrderTs = String(state.last_order_created_at || '1970-01-01T00:00:00Z');

  const newAttempts = await neonSql(
    `SELECT id, landing_path, origin_source, event_type, payment_method, error_code, error_message, order_number, utm, created_at
     FROM checkout_attempts
     WHERE id > $1
     ORDER BY id ASC
     LIMIT 25`,
    [lastAttemptId]
  );

  let sentCount = 0;
  if (newAttempts.length > 0) {
    const nextAttemptId = Number(newAttempts[newAttempts.length - 1].id);
    const first = newAttempts[0];
    const rowsHtml = newAttempts
      .map(
        (a) => `
      <tr>
        <td style="padding:6px;border-bottom:1px solid #E2E8F0;font-weight:700;">#${escapeHtml(a.id)}</td>
        <td style="padding:6px;border-bottom:1px solid #E2E8F0;">${escapeHtml(a.landing_path)}</td>
        <td style="padding:6px;border-bottom:1px solid #E2E8F0;">${escapeHtml(a.event_type)}</td>
        <td style="padding:6px;border-bottom:1px solid #E2E8F0;">${escapeHtml(a.origin_source || 'directo')} / ${escapeHtml(utmSummary(a.utm))}</td>
        <td style="padding:6px;border-bottom:1px solid #E2E8F0;">${escapeHtml(a.error_code || '')} ${escapeHtml(a.error_message || '')}</td>
        <td style="padding:6px;border-bottom:1px solid #E2E8F0;">${escapeHtml(formatMadrid(new Date(a.created_at)).clock)}</td>
      </tr>`
      )
      .join('');

    const html = `
<!DOCTYPE html><html lang="es"><body style="font-family:Arial,sans-serif;background:#F8FAFC;padding:24px;color:#0F172A;">
  <div style="max-width:720px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;padding:24px;">
    <h2 style="margin:0 0 8px;font-size:18px;">🔔 Nuevo intento real detectado en KIVANELI (${newAttempts.length})</h2>
    <p style="margin:0 0 16px;font-size:13px;color:#475569;">Vigilancia automática cloud (sin PII). Revisa los detalles:</p>
    <table style="width:100%;border-collapse:collapse;font-size:12px;">
      <thead><tr style="background:#F1F5F9;text-align:left;">
        <th style="padding:6px;">ID</th><th style="padding:6px;">Landing</th><th style="padding:6px;">Evento</th>
        <th style="padding:6px;">Origen / UTM</th><th style="padding:6px;">Error</th><th style="padding:6px;">Hora CET</th>
      </tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <p style="margin:18px 0 0;font-size:12px;"><a href="https://kivaneli.es/admin" style="color:#059669;font-weight:700;">Abrir Panel Admin →</a></p>
  </div>
</body></html>`;

    const subject = `🔔 Nuevo intento real detectado en KIVANELI — ${first.landing_path} (${first.event_type})`;
    const smtpRes = await sendSmtpHtml({ subject, html });
    console.log('WATCH_ALERT_SENT:', smtpRes.msgId, smtpRes.queued);
    sentCount = newAttempts.length;

    const nextState = {
      last_attempt_id: nextAttemptId,
      last_order_created_at:
        String(maxOrderRow.max_ts || '') > lastOrderTs ? String(maxOrderRow.max_ts) : lastOrderTs,
      updated_at: new Date().toISOString()
    };
    await neonSql(
      `INSERT INTO site_settings (key, value, updated_at)
       VALUES ('funnel_cloud_watcher_state', $1::jsonb, now())
       ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`,
      [JSON.stringify(nextState)]
    );
  } else {
    console.log('WATCH_NO_NEW_ATTEMPTS (last_id=' + lastAttemptId + ')');
  }

  return { initialized: false, newAttempts: sentCount };
}

function buildSectionRows(dayFunnelRows, dayAttemptRows, dayOrderRows) {
  const rows = [];
  for (const landing of ALL_LANDINGS) {
    const fMatches = dayFunnelRows.filter((r) => r.landing_path === landing);
    const aMatches = dayAttemptRows.filter((r) => r.landing_path === landing);
    const oMatches = dayOrderRows.filter((r) => orderToLanding(r) === landing);

    if (fMatches.length === 0 && aMatches.length === 0 && oMatches.length === 0) {
      rows.push({
        landing,
        origin: '—',
        visits: 0,
        view_content: 0,
        form_starts: 0,
        attempts: 0,
        errors: 0,
        orders_cod: 0,
        orders_card: 0,
        revenue: 0
      });
      continue;
    }

    const origins = [...new Set(fMatches.map((r) => r.origin_source).concat(aMatches.map((r) => r.origin_source)))];
    const originLabel = origins.length ? origins.join(', ') : 'directo';
    const visits = fMatches.reduce((s, r) => s + Number(r.visits || 0), 0);
    const view_content = fMatches.reduce((s, r) => s + Number(r.view_content || 0), 0);
    const form_starts = fMatches.reduce((s, r) => s + Number(r.form_starts || 0), 0);
    const funnel_errors = fMatches.reduce((s, r) => s + Number(r.checkout_errors || 0), 0);
    const orders_cod = oMatches.filter((o) => String(o.payment_method || '').toUpperCase() === 'COD').length;
    const orders_card = oMatches.filter((o) => String(o.payment_method || '').toUpperCase() !== 'COD').length;
    const revenue = oMatches.reduce((s, o) => s + Number(o.total_amount || 0), 0);

    rows.push({
      landing,
      origin: originLabel,
      visits,
      view_content,
      form_starts,
      attempts: aMatches.length,
      errors: Math.max(funnel_errors, aMatches.filter((a) => a.event_type !== 'FORM_START').length),
      orders_cod,
      orders_card,
      revenue: Number(revenue.toFixed(2))
    });
  }
  return rows;
}

function renderHtmlTable(rows) {
  const tr = rows
    .map(
      (r) => `
    <tr>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;font-weight:700;">${escapeHtml(r.landing)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;color:#475569;">${escapeHtml(r.origin)}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;text-align:right;">${r.visits}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;text-align:right;">${r.view_content}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;text-align:right;">${r.form_starts}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;text-align:right;">${r.attempts}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;text-align:right;">${r.errors}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;text-align:right;">${r.orders_cod}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;text-align:right;">${r.orders_card}</td>
      <td style="padding:6px 8px;border-bottom:1px solid #E2E8F0;text-align:right;font-weight:700;">${escapeHtml(formatEur(r.revenue))}</td>
    </tr>`
    )
    .join('');

  return `
  <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:18px;">
    <thead>
      <tr style="background:#0F172A;color:#FFFFFF;text-align:left;">
        <th style="padding:7px 8px;">Landing</th>
        <th style="padding:7px 8px;">Origen/UTM</th>
        <th style="padding:7px 8px;text-align:right;">Visitas</th>
        <th style="padding:7px 8px;text-align:right;">VC</th>
        <th style="padding:7px 8px;text-align:right;">form_start</th>
        <th style="padding:7px 8px;text-align:right;">Intentos</th>
        <th style="padding:7px 8px;text-align:right;">Errores</th>
        <th style="padding:7px 8px;text-align:right;">COD</th>
        <th style="padding:7px 8px;text-align:right;">Tarjeta</th>
        <th style="padding:7px 8px;text-align:right;">Fact.</th>
      </tr>
    </thead>
    <tbody>${tr}</tbody>
  </table>`;
}

function renderMdTable(rows) {
  const lines = [
    '| Landing | Origen/UTM | Visitas | ViewContent | form_start real | Intentos | Errores | Pedidos COD | Pedidos Tarjeta | Facturación |',
    '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|'
  ];
  for (const r of rows) {
    lines.push(
      `| \`${r.landing}\` | ${r.origin} | ${r.visits} | ${r.view_content} | ${r.form_starts} | ${r.attempts} | ${r.errors} | ${r.orders_cod} | ${r.orders_card} | ${formatEur(r.revenue)} |`
    );
  }
  return lines.join('\n');
}

async function runDailyReport() {
  await runWatchCheck();

  const [{ today_str: todayStr, yesterday_str: yesterdayStr }] = await neonSql(`
    SELECT
      (now() AT TIME ZONE 'Europe/Madrid')::date::text AS today_str,
      ((now() AT TIME ZONE 'Europe/Madrid')::date - 1)::text AS yesterday_str
  `);

  const madridNow = formatMadrid(new Date());

  const funnelRows = await neonSql(
    `SELECT day::text AS day, landing_path, origin_source, visits, view_content, form_starts, leads_cod, purchases_card, checkout_errors
     FROM landing_funnel_daily
     WHERE day::text IN ($1, $2)
     ORDER BY day DESC, landing_path ASC`,
    [yesterdayStr, todayStr]
  );

  const attemptRows = await neonSql(
    `SELECT id, landing_path, origin_source, event_type, error_code, error_message, utm,
            (created_at AT TIME ZONE 'Europe/Madrid')::date::text AS day,
            EXTRACT(HOUR FROM (created_at AT TIME ZONE 'Europe/Madrid'))::int AS madrid_hour,
            created_at
     FROM checkout_attempts
     WHERE (created_at AT TIME ZONE 'Europe/Madrid')::date::text IN ($1, $2)
     ORDER BY created_at DESC`,
    [yesterdayStr, todayStr]
  );

  const orderRows = await neonSql(
    `SELECT order_number, payment_method, shipping_status, payment_status, total_amount, cross_sell_data, cart_items, utm,
            (created_at AT TIME ZONE 'Europe/Madrid')::date::text AS day,
            EXTRACT(HOUR FROM (created_at AT TIME ZONE 'Europe/Madrid'))::int AS madrid_hour,
            created_at
     FROM orders
     WHERE shipping_status <> 'CANCELLED'
       AND (created_at AT TIME ZONE 'Europe/Madrid')::date::text IN ($1, $2)
     ORDER BY created_at DESC`,
    [yesterdayStr, todayStr]
  );

  const yFunnel = funnelRows.filter((r) => r.day === yesterdayStr);
  const yAttempts = attemptRows.filter((r) => r.day === yesterdayStr);
  const yOrders = orderRows.filter((r) => r.day === yesterdayStr);
  const yEveAttempts = yAttempts.filter((r) => Number(r.madrid_hour) >= 19);
  const yEveOrders = yOrders.filter((r) => Number(r.madrid_hour) >= 19);

  const tFunnel = funnelRows.filter((r) => r.day === todayStr);
  const tAttempts = attemptRows.filter((r) => r.day === todayStr);
  const tOrders = orderRows.filter((r) => r.day === todayStr);

  const yesterdayTable = buildSectionRows(yFunnel, yAttempts, yOrders);
  const todayTable = buildSectionRows(tFunnel, tAttempts, tOrders);

  const totals = (rows) =>
    rows.reduce(
      (acc, r) => ({
        visits: acc.visits + r.visits,
        vc: acc.vc + r.view_content,
        fs: acc.fs + r.form_starts,
        att: acc.att + r.attempts,
        err: acc.err + r.errors,
        cod: acc.cod + r.orders_cod,
        card: acc.card + r.orders_card,
        rev: Number((acc.rev + r.revenue).toFixed(2))
      }),
      { visits: 0, vc: 0, fs: 0, att: 0, err: 0, cod: 0, card: 0, rev: 0 }
    );

  const yTot = totals(yesterdayTable);
  const tTot = totals(todayTable);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const reportObj = {
    generatedAtUtc: new Date().toISOString(),
    generatedAtMadrid: `${madridNow.day} ${madridNow.clock} CET`,
    yesterday: {
      day: yesterdayStr,
      totals: yTot,
      post1900: {
        attemptsCount: yEveAttempts.length,
        ordersCount: yEveOrders.length,
        revenue: Number(yEveOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0).toFixed(2))
      },
      landings: yesterdayTable
    },
    today: {
      day: todayStr,
      cutoffMadrid: `${madridNow.clock} CET`,
      totals: tTot,
      landings: todayTable
    },
    funnelOriginNote:
      'landing_funnel_daily agrega totales diarios (sin desglose horario); checkout_attempts y orders sí incluyen marca horaria exacta para el cruce 19:00–23:59 CET.'
  };

  const md = [
    `# Corte diario KIVANELI — ${todayStr} (${madridNow.clock} CET)`,
    '',
    `- **Ayer (${yesterdayStr}, 00:00–23:59 CET):** ${yTot.visits} visitas · ${yTot.fs} form_start · ${yTot.att} intentos · ${yTot.err} errores · ${yTot.cod + yTot.card} pedidos (${formatEur(yTot.rev)})`,
    `- **Ventana post-publicación 19:00–23:59 CET (${yesterdayStr}):** ${yEveAttempts.length} intentos registrados · ${yEveOrders.length} pedidos (${formatEur(reportObj.yesterday.post1900.revenue)})`,
    `- **Hoy (${todayStr}, hasta ${madridNow.clock} CET):** ${tTot.visits} visitas · ${tTot.fs} form_start · ${tTot.att} intentos · ${tTot.err} errores · ${tTot.cod + tTot.card} pedidos (${formatEur(tTot.rev)})`,
    '',
    `## Ayer (${yesterdayStr})`,
    renderMdTable(yesterdayTable),
    '',
    `## Hoy (${todayStr} hasta ${madridNow.clock} CET)`,
    renderMdTable(todayTable),
    '',
    `> Nota técnica: ${reportObj.funnelOriginNote}`
  ].join('\n');

  fs.writeFileSync(path.join(OUT_DIR, `corte_${todayStr}.json`), JSON.stringify(reportObj, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, `corte_${todayStr}.md`), md);

  const html = `
<!DOCTYPE html><html lang="es"><body style="font-family:Arial,sans-serif;background:#F8FAFC;padding:20px;color:#0F172A;">
  <div style="max-width:860px;margin:0 auto;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:18px;padding:24px;">
    <h1 style="margin:0 0 6px;font-size:20px;">📊 Corte diario KIVANELI · ${escapeHtml(todayStr)} (${escapeHtml(madridNow.clock)} CET)</h1>
    <p style="margin:0 0 18px;font-size:13px;color:#475569;">Informe automático sin cookies ni PII para cruzar con publicaciones de las 19:00 CET.</p>

    <div style="background:#F1F5F9;border-radius:12px;padding:12px 16px;font-size:13px;margin-bottom:18px;">
      <strong>Ventana post-publicación 19:00–23:59 CET (${escapeHtml(yesterdayStr)}):</strong>
      ${yEveAttempts.length} intento(s) con hora exacta · ${yEveOrders.length} pedido(s) (${escapeHtml(formatEur(reportObj.yesterday.post1900.revenue))}).
    </div>

    <h2 style="font-size:15px;margin:14px 0 8px;">Ayer (${escapeHtml(yesterdayStr)} · 00:00–23:59 CET)</h2>
    ${renderHtmlTable(yesterdayTable)}
    <p style="font-size:12px;color:#475569;margin:-8px 0 18px;"><strong>Total ayer:</strong> ${yTot.visits} visitas · ${yTot.fs} form_start · ${yTot.att} intentos · ${yTot.err} errores · ${yTot.cod} COD / ${yTot.card} Tarjeta (${escapeHtml(formatEur(yTot.rev))})</p>

    <h2 style="font-size:15px;margin:14px 0 8px;">Hoy (${escapeHtml(todayStr)} · acumulado hasta ${escapeHtml(madridNow.clock)} CET)</h2>
    ${renderHtmlTable(todayTable)}
    <p style="font-size:12px;color:#475569;margin:-8px 0 16px;"><strong>Total hoy:</strong> ${tTot.visits} visitas · ${tTot.fs} form_start · ${tTot.att} intentos · ${tTot.err} errores · ${tTot.cod} COD / ${tTot.card} Tarjeta (${escapeHtml(formatEur(tTot.rev))})</p>

    <p style="font-size:11px;color:#64748B;margin:14px 0 0;">Nota: ${escapeHtml(reportObj.funnelOriginNote)}</p>
  </div>
</body></html>`;

  const subject = `📊 Corte diario KIVANELI · ${todayStr} (embudo por landing + cruce posts 19:00)`;
  const smtpRes = await sendSmtpHtml({ subject, html });
  console.log('DAILY_REPORT_SENT:', todayStr, smtpRes.msgId, smtpRes.queued);
}

(async () => {
  if (MODE === 'watch') {
    await runWatchCheck();
  } else {
    await runDailyReport();
  }
})().catch((e) => {
  console.error('DAILY_REPORT_ERR:', e.message);
  process.exit(1);
});
