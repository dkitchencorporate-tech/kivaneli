// Handler: High-security Admin authentication (timing-safe password check + 6-digit email 2FA OTP + revocable JWT)

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { sql } = require('../_db');
const {
  DUMMY_BCRYPT_HASH,
  getOrInitTokenVersion,
  bumpTokenVersion,
  signAdminToken,
  requireAdmin
} = require('../_auth');
const { sendEmail } = require('../_email');
const {
  ensureSecuritySchema,
  getClientIp,
  applyCors,
  enforceRateLimit,
  logAdminAction,
  sendSafeError,
  timingSafeTextEqual
} = require('../_security');

function maskEmail(email) {
  const parts = String(email || '').split('@');
  if (parts.length !== 2) return '***';
  const local = parts[0];
  const domain = parts[1];
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function otpEmailHtml(code, ip, isReset = false) {
  const badge = isReset ? 'Recuperación de contraseña' : 'Verificación en 2 pasos (2FA)';
  const heading = isReset ? 'Código para restablecer tu contraseña' : 'Código de acceso al Panel';
  const lead = isReset
    ? 'Introduce este código de un solo uso para guardar una nueva contraseña en <strong>kivaneli.es/admin</strong>:'
    : 'Introduce este código de un solo uso para acceder a <strong>kivaneli.es/admin</strong>:';
  return `
<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background-color:#FAF7F2;">
  <div style="background-color:#FAF7F2;padding:32px 16px;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;">
      <div style="text-align:center;padding-bottom:20px;">
        <span style="font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:700;letter-spacing:5px;color:#181514;">KIVANELI<span style="color:#D48B80;">.</span></span>
      </div>
      <div style="background:#ffffff;border-radius:24px;padding:32px 28px;border:1px solid #F0DAD5;box-shadow:0 12px 30px rgba(24,21,20,0.06);text-align:center;">
        <span style="display:inline-block;background:#FDF2F4;color:#B86B60;font-size:11px;font-weight:700;letter-spacing:0.5px;text-transform:uppercase;padding:6px 14px;border-radius:999px;">${badge}</span>
        <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#181514;margin:18px 0 10px;">${heading}</h1>
        <p style="font-size:13.5px;color:#6B6560;line-height:1.6;margin:0 0 22px;">
          ${lead}
        </p>
        <div style="background:#FAF7F2;border:1px solid #F0DAD5;border-radius:16px;padding:18px;font-family:monospace;font-size:32px;font-weight:800;letter-spacing:8px;color:#181514;margin-bottom:20px;">
          ${code}
        </div>
        <p style="font-size:12px;color:#78716C;line-height:1.6;margin:0;">
          Caduca en <strong>10 minutos</strong> · IP solicitante: <code>${String(ip || 'unknown').replace(/[<>&"]/g, '')}</code>
        </p>
      </div>
    </div>
  </div>
</body>
</html>`;
}

async function getEffectivePasswordHash(envHash) {
  try {
    const [row] = await sql`SELECT value FROM site_settings WHERE key = 'admin_auth_override' LIMIT 1`;
    const overrideHash = row && row.value && typeof row.value.password_hash === 'string'
      ? row.value.password_hash
      : '';
    if (overrideHash && overrideHash.startsWith('$2')) return overrideHash;
  } catch (_) {}
  return envHash;
}

module.exports = async (req, res) => {
  applyCors(req, res, { methods: 'POST, OPTIONS', noStore: true });

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, error: 'Method Not Allowed' });

  const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
  const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH;
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD_HASH || !process.env.ADMIN_JWT_SECRET) {
    return sendSafeError(res, new Error('Missing admin auth env vars'), 'admin-login:env');
  }

  try {
    await ensureSecuritySchema();
    const body = req.body || {};
    const action = String(body.action || '').trim();

    // Flow 1: Revoke all active admin tokens for this account
    if (action === 'logout_all' || action === 'logout') {
      const payload = await requireAdmin(req);
      await bumpTokenVersion(payload.sub);
      await logAdminAction(req, payload.sub, 'logout_all');
      return res.status(200).json({ success: true });
    }

    // Flow 2: Verify 6-digit OTP code from step 1
    if (action === 'verify_otp') {
      await enforceRateLimit(req, res, 'admin_otp_verify', 8, 900);

      const challengeId = String(body.challenge_id || '').trim();
      const code = String(body.code || '').trim();

      if (!challengeId || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ success: false, error: 'Código de 6 dígitos o desafío inválido' });
      }

      const [row] = await sql`
        SELECT challenge_id, email, code_hash, attempts, expires_at, used_at
        FROM admin_otp_codes
        WHERE challenge_id = ${challengeId}
          AND email = ${ADMIN_EMAIL.toLowerCase()}
          AND used_at IS NULL
          AND expires_at > now()
      `;

      if (!row || Number(row.attempts) >= 5) {
        return res.status(401).json({ success: false, error: 'Código inválido o caducado. Vuelve a iniciar sesión.' });
      }

      const submittedHash = crypto.createHash('sha256').update(code).digest('hex');
      if (!timingSafeTextEqual(submittedHash, row.code_hash)) {
        await sql`
          UPDATE admin_otp_codes SET attempts = attempts + 1 WHERE challenge_id = ${challengeId}
        `;
        await logAdminAction(req, row.email, 'login_2fa_failed', challengeId);
        return res.status(401).json({ success: false, error: 'Código de verificación incorrecto' });
      }

      const [usedRow] = await sql`
        UPDATE admin_otp_codes
        SET used_at = now()
        WHERE challenge_id = ${challengeId} AND used_at IS NULL AND expires_at > now()
        RETURNING email
      `;
      if (!usedRow) {
        return res.status(401).json({ success: false, error: 'Código ya utilizado o caducado.' });
      }

      const tokenVersion = await getOrInitTokenVersion(usedRow.email);
      const token = signAdminToken(usedRow.email, tokenVersion);
      await logAdminAction(req, usedRow.email, 'login_2fa_ok', challengeId);

      return res.status(200).json({ success: true, token, expires_in: 43200 });
    }

    // Flow 2b: Request 6-digit password reset code via email
    if (action === 'forgot_password') {
      await enforceRateLimit(req, res, 'admin_forgot_password', 5, 900);

      const normalizedEmail = String(body.email || '').trim().toLowerCase();
      if (normalizedEmail !== ADMIN_EMAIL.toLowerCase()) {
        await logAdminAction(req, normalizedEmail || 'unknown', 'forgot_password_denied');
        return res.status(401).json({ success: false, error: 'Correo no autorizado' });
      }

      sql`DELETE FROM admin_otp_codes WHERE expires_at < now() - interval '1 hour'`.catch(() => {});

      const code = crypto.randomInt(100000, 1000000).toString();
      const challengeId = crypto.randomUUID();
      const codeHash = crypto.createHash('sha256').update(code).digest('hex');
      const resetScopeEmail = `reset:${ADMIN_EMAIL.toLowerCase()}`;

      await sql`
        INSERT INTO admin_otp_codes (challenge_id, email, code_hash, expires_at)
        VALUES (${challengeId}, ${resetScopeEmail}, ${codeHash}, now() + interval '10 minutes')
      `;

      try {
        const mailResult = await sendEmail({
          to: ADMIN_EMAIL,
          subject: `Recuperación de contraseña KIVANELI Admin: ${code}`,
          html: otpEmailHtml(code, getClientIp(req), true)
        });
        if (mailResult && mailResult.skipped) {
          await sql`DELETE FROM admin_otp_codes WHERE challenge_id = ${challengeId}`.catch(() => {});
          return res.status(503).json({
            success: false,
            error: 'No se pudo enviar el código de recuperación por correo. Comprueba la configuración SMTP.'
          });
        }
      } catch (mailErr) {
        console.error('Admin forgot-password email error:', mailErr);
        await sql`DELETE FROM admin_otp_codes WHERE challenge_id = ${challengeId}`.catch(() => {});
        return res.status(503).json({
          success: false,
          error: 'No se pudo enviar el código de recuperación por correo. Comprueba la configuración SMTP.'
        });
      }

      await logAdminAction(req, ADMIN_EMAIL.toLowerCase(), 'forgot_password_otp_sent', challengeId);

      return res.status(200).json({
        success: true,
        challenge_id: challengeId,
        masked_email: maskEmail(ADMIN_EMAIL),
        expires_in: 600
      });
    }

    // Flow 2c: Verify recovery code and store new bcrypt password hash in site_settings
    if (action === 'reset_password') {
      await enforceRateLimit(req, res, 'admin_reset_password', 8, 900);

      const challengeId = String(body.challenge_id || '').trim();
      const code = String(body.code || '').trim();
      const newPassword = String(body.new_password || '');
      const resetScopeEmail = `reset:${ADMIN_EMAIL.toLowerCase()}`;

      if (!challengeId || !/^\d{6}$/.test(code)) {
        return res.status(400).json({ success: false, error: 'Código de 6 dígitos o desafío inválido' });
      }
      if (newPassword.length < 10 || newPassword.length > 128) {
        return res.status(400).json({ success: false, error: 'La nueva contraseña debe tener entre 10 y 128 caracteres' });
      }

      const [row] = await sql`
        SELECT challenge_id, email, code_hash, attempts
        FROM admin_otp_codes
        WHERE challenge_id = ${challengeId}
          AND email = ${resetScopeEmail}
          AND used_at IS NULL
          AND expires_at > now()
      `;

      if (!row || Number(row.attempts) >= 5) {
        return res.status(401).json({ success: false, error: 'Código inválido o caducado. Solicita uno nuevo.' });
      }

      const submittedHash = crypto.createHash('sha256').update(code).digest('hex');
      if (!timingSafeTextEqual(submittedHash, row.code_hash)) {
        await sql`
          UPDATE admin_otp_codes SET attempts = attempts + 1 WHERE challenge_id = ${challengeId}
        `;
        await logAdminAction(req, ADMIN_EMAIL.toLowerCase(), 'reset_password_failed', challengeId);
        return res.status(401).json({ success: false, error: 'Código de recuperación incorrecto' });
      }

      const [usedRow] = await sql`
        UPDATE admin_otp_codes
        SET used_at = now()
        WHERE challenge_id = ${challengeId}
          AND email = ${resetScopeEmail}
          AND used_at IS NULL
          AND expires_at > now()
        RETURNING challenge_id
      `;
      if (!usedRow) {
        return res.status(401).json({ success: false, error: 'Código ya utilizado o caducado.' });
      }

      const newHash = await bcrypt.hash(newPassword, 12);
      const overridePayload = JSON.stringify({
        password_hash: newHash,
        updated_at: new Date().toISOString()
      });

      await sql`
        CREATE TABLE IF NOT EXISTS site_settings (
          key TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT now()
        )
      `;
      await sql`
        INSERT INTO site_settings (key, value, updated_at)
        VALUES ('admin_auth_override', ${overridePayload}::jsonb, now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
      `;

      await bumpTokenVersion(ADMIN_EMAIL.toLowerCase());
      await logAdminAction(req, ADMIN_EMAIL.toLowerCase(), 'admin_password_reset', challengeId);

      return res.status(200).json({ success: true });
    }

    // Flow 3: Verify email + password (timing-safe) and dispatch 2FA OTP email
    await enforceRateLimit(req, res, 'admin_login', 8, 900);

    const normalizedEmail = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!normalizedEmail || !password) {
      return res.status(400).json({ success: false, error: 'Email y contraseña requeridos' });
    }

    const emailMatches = normalizedEmail === ADMIN_EMAIL.toLowerCase();
    const activeHash = emailMatches ? await getEffectivePasswordHash(ADMIN_PASSWORD_HASH) : DUMMY_BCRYPT_HASH;
    const passwordMatches = await bcrypt.compare(password, activeHash);

    if (!emailMatches || !passwordMatches) {
      await logAdminAction(req, normalizedEmail || 'unknown', 'login_failed');
      return res.status(401).json({ success: false, error: 'Credenciales incorrectas' });
    }

    sql`DELETE FROM admin_otp_codes WHERE expires_at < now() - interval '1 hour'`.catch(() => {});

    const code = crypto.randomInt(100000, 1000000).toString();
    const challengeId = crypto.randomUUID();
    const codeHash = crypto.createHash('sha256').update(code).digest('hex');

    await sql`
      INSERT INTO admin_otp_codes (challenge_id, email, code_hash, expires_at)
      VALUES (${challengeId}, ${ADMIN_EMAIL.toLowerCase()}, ${codeHash}, now() + interval '10 minutes')
    `;

    try {
      const mailResult = await sendEmail({
        to: ADMIN_EMAIL,
        subject: `Código de acceso KIVANELI Admin: ${code}`,
        html: otpEmailHtml(code, getClientIp(req))
      });
      if (mailResult && mailResult.skipped) {
        await sql`DELETE FROM admin_otp_codes WHERE challenge_id = ${challengeId}`.catch(() => {});
        return res.status(503).json({
          success: false,
          error: 'No se pudo enviar el código de verificación por correo. Comprueba la configuración SMTP.'
        });
      }
    } catch (mailErr) {
      console.error('Admin 2FA email error:', mailErr);
      await sql`DELETE FROM admin_otp_codes WHERE challenge_id = ${challengeId}`.catch(() => {});
      return res.status(503).json({
        success: false,
        error: 'No se pudo enviar el código de verificación por correo. Comprueba la configuración SMTP.'
      });
    }

    await logAdminAction(req, ADMIN_EMAIL.toLowerCase(), 'login_otp_sent', challengeId);

    return res.status(200).json({
      success: true,
      requires_2fa: true,
      challenge_id: challengeId,
      masked_email: maskEmail(ADMIN_EMAIL),
      expires_in: 600
    });
  } catch (error) {
    return sendSafeError(res, error, 'admin-login');
  }
};
