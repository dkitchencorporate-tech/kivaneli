const jwt = require('jsonwebtoken');
const { sql } = require('./_db');
const { ensureSecuritySchema } = require('./_security');

const JWT_ISSUER = 'kivaneli-central';
const ADMIN_TOKEN_TTL = '12h';
// Dummy bcrypt hash so invalid-email logins spend the same time as valid-email logins.
const DUMMY_BCRYPT_HASH = '$2a$12$9zzTZpFk7M/dRpP57Vcyv.eK.MKOuASHi4O/BWLKDmdNbDyAc9mdG';

function getAdminJwtSecret() {
  if (!process.env.ADMIN_JWT_SECRET) {
    throw new Error('Missing required env var ADMIN_JWT_SECRET');
  }
  return process.env.ADMIN_JWT_SECRET;
}

async function getOrInitTokenVersion(email) {
  await ensureSecuritySchema();
  const normalized = String(email || '').trim().toLowerCase();
  const [row] = await sql`
    INSERT INTO admin_auth_state (email, token_version)
    VALUES (${normalized}, 1)
    ON CONFLICT (email) DO UPDATE SET email = admin_auth_state.email
    RETURNING token_version
  `;
  return row ? Number(row.token_version) : 1;
}

async function bumpTokenVersion(email) {
  await ensureSecuritySchema();
  const normalized = String(email || '').trim().toLowerCase();
  const [row] = await sql`
    INSERT INTO admin_auth_state (email, token_version, updated_at)
    VALUES (${normalized}, 2, now())
    ON CONFLICT (email) DO UPDATE
      SET token_version = admin_auth_state.token_version + 1,
          updated_at = now()
    RETURNING token_version
  `;
  return row ? Number(row.token_version) : 2;
}

function signAdminToken(email, tokenVersion) {
  const secret = getAdminJwtSecret();
  return jwt.sign(
    {
      sub: String(email).trim().toLowerCase(),
      role: 'admin',
      ver: Number(tokenVersion),
      mfa: true
    },
    secret,
    {
      algorithm: 'HS256',
      issuer: JWT_ISSUER,
      expiresIn: ADMIN_TOKEN_TTL
    }
  );
}

async function requireAdmin(req) {
  const secret = getAdminJwtSecret();
  const rawHeader = (req && req.headers && (req.headers['authorization'] || req.headers['Authorization'])) || '';
  const authHeader = Array.isArray(rawHeader) ? rawHeader[0] : String(rawHeader);
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    const err = new Error('Missing Authorization token');
    err.statusCode = 401;
    throw err;
  }

  let payload;
  try {
    payload = jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: JWT_ISSUER
    });
  } catch (e) {
    const err = new Error('Invalid or expired token');
    err.statusCode = 401;
    throw err;
  }

  if (
    !payload ||
    payload.role !== 'admin' ||
    payload.mfa !== true ||
    typeof payload.ver !== 'number' ||
    typeof payload.sub !== 'string'
  ) {
    const err = new Error('Invalid session claims');
    err.statusCode = 401;
    throw err;
  }

  await ensureSecuritySchema();
  const [state] = await sql`
    SELECT token_version FROM admin_auth_state WHERE email = ${payload.sub.toLowerCase()}
  `;

  if (!state || Number(state.token_version) !== payload.ver) {
    const err = new Error('Sesión revocada o expirada');
    err.statusCode = 401;
    throw err;
  }

  return payload;
}

module.exports = {
  JWT_ISSUER,
  ADMIN_TOKEN_TTL,
  DUMMY_BCRYPT_HASH,
  getOrInitTokenVersion,
  bumpTokenVersion,
  signAdminToken,
  requireAdmin
};
