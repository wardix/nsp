import { jwt, decode } from 'hono/jwt'
import { getConnInfo } from 'hono/bun'
import { Context, Next } from 'hono'
import db from '../db'
import { hasPermission, type Permission } from '../../shared/permissions'
import type { AppVariables, JwtPayload } from '../types/auth'
import { isPublicAuthPath } from '../lib/authPaths'
import { getClientIp } from '../lib/audit'

export const MIN_JWT_SECRET_LENGTH = 32;

export function validateJwtSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) {
    throw new Error('JWT_SECRET environment variable is required');
  }
  if (trimmed.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long`);
  }
  return secret;
}

export const secretKey: string = validateJwtSecret(process.env.JWT_SECRET || Bun.env.JWT_SECRET || '');

export const refreshSecretKey: string =
  process.env.JWT_REFRESH_SECRET ||
  Bun.env.JWT_REFRESH_SECRET ||
  `${secretKey}:refresh`;

type AppContext = Context<{ Variables: AppVariables }>

export const authMiddleware = async (c: Context, next: Next) => {
  if (isPublicAuthPath(c.req.path)) {
    return next()
  }

  const authHeader = c.req.header('Authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.split(' ')[1];

    // Decode token to extract jti for blacklist check (without full verification)
    try {
      const decoded = decode(token);
      const jti = decoded.payload?.jti as string | undefined;

      if (jti) {
        // Check blacklist by jti_token instead of full JWT string
        const blacklisted = await db.query(
          "SELECT 1 FROM token_blacklist WHERE jti_token = ?"
        ).get(jti);
        if (blacklisted) {
          return c.json({ success: false, message: 'Token is blacklisted' }, 401);
        }
      }
    } catch (e) {
      // If decoding fails, JWT middleware will handle it later
      console.warn('Failed to decode token for blacklist check:', e);
    }
  }

  const jwtMiddleware = jwt({
    secret: secretKey,
    alg: 'HS256',
  })
  let authError: { status: 401 | 403; message: string } | null = null;
  const result = await jwtMiddleware(c, async () => {
    const payload = c.get('jwtPayload') as JwtPayload | undefined;
    if (payload?.typ === 'refresh') {
      authError = { status: 401, message: 'Refresh token cannot be used as access token' };
      return;
    }
    if (payload?.typ !== 'access') {
      authError = { status: 401, message: 'Invalid token type: access token required' };
      return;
    }

    // For admin tokens, require token version claim (ver), ensure admin still exists,
    // role matches, and token_version has not been bumped
    if (payload.role !== 'member') {
      if (!payload.sub) {
        authError = { status: 401, message: 'Invalid token: missing subject' };
        return;
      }
      if (typeof payload.ver !== 'number' || !Number.isFinite(payload.ver)) {
        authError = { status: 401, message: 'Invalid token: missing token version' };
        return;
      }

      const admin = await db
        .query('SELECT id, role, token_version FROM admins WHERE id = ?')
        .get<{ id: string; role: string; token_version?: number | null }>(payload.sub);

      if (!admin) {
        authError = { status: 401, message: 'User no longer exists or session revoked' };
        return;
      }
      if (admin.role !== payload.role) {
        authError = { status: 401, message: 'Session revoked due to role change' };
        return;
      }
      if (Number(payload.ver) !== Number(admin.token_version ?? 0)) {
        authError = { status: 401, message: 'Session has been revoked' };
        return;
      }
    }

    const method = c.req.method.toUpperCase();
    if (payload?.preview === true && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      authError = { status: 403, message: 'Forbidden: preview session is read-only' };
      return;
    }
    await next();
  });
  if (authError) {
    const err = authError as { status: 401 | 403; message: string };
    return c.json({ success: false, message: err.message }, err.status);
  }
  return result;
}

export const requirePermission = (permission: Permission) => {
  return async (c: AppContext, next: Next) => {
    const payload = c.get('jwtPayload') as JwtPayload | undefined
    if (!payload || !payload.role) {
      return c.json({ success: false, message: 'Unauthorized' }, 401)
    }

    if (!hasPermission(payload.role, permission)) {
      return c.json({ success: false, message: `Forbidden: requires ${permission} permission` }, 403)
    }

    return next()
  }
}

export const requireAdmin = async (c: AppContext, next: Next) => {
  const payload = c.get('jwtPayload') as JwtPayload | undefined
  if (!payload || (payload.role !== 'admin' && payload.role !== 'superadmin')) {
    return c.json({ success: false, message: 'Forbidden: admin access required' }, 403)
  }
  return next()
}

/**
 * Atomic rate limit check using PostgreSQL's ON CONFLICT ... DO UPDATE RETURNING.
 * This is race-safe because the entire operation (check + increment) happens in a single SQL statement.
 *
 * @param key - Unique identifier for the rate limit bucket (e.g., 'ip:192.168.1.1', 'account:user123')
 * @param limit - Maximum number of requests allowed within the window
 * @param windowMs - Window duration in milliseconds
 * @returns true if request is allowed, false if rate limited (429)
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowMs: number
): Promise<boolean> {
  const enabled = (process.env.RATE_LIMIT_ENABLED ?? Bun.env.RATE_LIMIT_ENABLED ?? 'true') !== 'false';
  if (!enabled || process.env.BYPASS_RATE_LIMIT === 'true' || Bun.env.BYPASS_RATE_LIMIT === 'true') {
    return true;
  }

  const now = Date.now();

  // Atomic upsert: increment count atomically, reset window if expired
  // ON CONFLICT uses the primary key (ip column) to determine if it's an insert or update
  const result = await db.query(
    `INSERT INTO rate_limits (ip, count, reset_at)
     VALUES (?, 1, ?)
     ON CONFLICT (ip) DO UPDATE SET
       count = CASE
         WHEN rate_limits.reset_at < ? THEN 1
         ELSE rate_limits.count + 1
       END,
       reset_at = CASE
         WHEN rate_limits.reset_at < ? THEN ?
         ELSE rate_limits.reset_at
       END
     RETURNING count`
  ).get<{ count: number }>(key, now + windowMs, now, now, now + windowMs);

  const currentCount = result?.count ?? 1;

  // Return false (rate limited) if limit exceeded
  return currentCount <= limit;
}

/**
 * Checks if a key has exceeded its rate limit without incrementing.
 */
export async function isKeyRateLimited(key: string, limit: number): Promise<boolean> {
  const enabled = (process.env.RATE_LIMIT_ENABLED ?? Bun.env.RATE_LIMIT_ENABLED ?? 'true') !== 'false';
  if (!enabled || process.env.BYPASS_RATE_LIMIT === 'true' || Bun.env.BYPASS_RATE_LIMIT === 'true') {
    return false;
  }

  const now = Date.now();
  const row = await db
    .query('SELECT count, reset_at FROM rate_limits WHERE ip = ?')
    .get<{ count: number; reset_at: number }>(key);

  if (!row) return false;
  if (row.reset_at < now) return false;
  return row.count >= limit;
}

/**
 * Clears rate limit counter for a specific key (e.g. on successful login).
 */
export async function clearRateLimit(key: string): Promise<void> {
  await db.run('DELETE FROM rate_limits WHERE ip = ?', [key]);
}

/**
 * @deprecated Use checkRateLimit(key, limit, windowMs) instead for atomic race-safe rate limiting.
 * Kept for backward compatibility with existing code.
 */
export async function rateLimitLogin(ip: string): Promise<boolean> {
  return checkRateLimit(`ip:${ip}`, 5, 15 * 60 * 1000);
}

/**
 * Global API rate limiter (optional, disabled by default).
 * Use when NOT behind nginx reverse proxy with its own rate limiting.
 *
 * When RATE_LIMIT_ENABLED=true AND this middleware is applied:
 * - All /api/v1/* requests are rate limited to 60 req/min per IP
 * - Prevents API abuse when deployed without reverse proxy
 *
 * Set GLOBAL_API_RATE_LIMIT=false or remove this middleware from server/index.ts
 * if using nginx or other reverse proxy for rate limiting.
 */
export const apiRateLimit = async (c: Context, next: Next) => {
  // Check if global API rate limit is enabled
  const globalApiLimitEnabled = process.env.GLOBAL_API_RATE_LIMIT === 'true' || Bun.env.GLOBAL_API_RATE_LIMIT === 'true';

  if (!globalApiLimitEnabled) {
    return next(); // Skip rate limiting when behind nginx or disabled
  }

  const ip = getClientIp(c);
  const allowed = await checkRateLimit(`api:${ip}`, 60, 60 * 1000); // 60 req/min per IP

  if (!allowed) {
    return c.json({ success: false, message: 'Too many requests. Please try again later.' }, 429);
  }

  return next();
};
