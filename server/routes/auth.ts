import { Hono } from 'hono'
import { sign, decode, verify } from 'hono/jwt'
import { setCookie, getCookie, deleteCookie } from 'hono/cookie'
import db from '../db'
import {
  findAdminByEmail,
  findAdminById,
  findAdminByGoogleOrEmail,
  getSsoAutoRegisterSetting,
  getSsoAllowedDomains,
  isEmailDomainAllowed,
  createSsoAdmin,
  linkGoogleAccount,
  checkRefreshTokenRevoked,
  revokeAllAdminRefreshTokens,
  blacklistRefreshToken,
  blacklistAccessToken,
  getTotpStatus,
  saveTotpSetup,
  getAdminTotpData,
  enableTotp,
  disableTotp,
  updateRecoveryCodes,
} from '../services/authService'
import { loginSchema } from '../schemas'
import { secretKey, refreshSecretKey, checkRateLimit, isKeyRateLimited, clearRateLimit } from '../middleware'
import { verifyGoogleToken } from '../google-auth'
import { generateSecret, verifyToken, generateRecoveryCodes, hashRecoveryCodes, consumeRecoveryCode, totpUrl } from '../lib/totp'
import { getClientIp } from '../lib/audit'
import {
  accessTokenExpUnix,
  refreshTokenExpUnix,
  ACCESS_TOKEN_TTL_SEC,
  REFRESH_TOKEN_TTL_SEC,
} from '../lib/tokenTtl'

const auth = new Hono()

auth.post('/login', async (c) => {
  const ip = getClientIp(c)

  // Rate limit login: max 5 requests per 15 minutes per IP (atomic, race-safe)
  // Key uses 'login:' prefix to isolate from SSO counter (prevents DoS vector)
  if (!(await checkRateLimit(`login:${ip}`, 5, 15 * 60 * 1000))) {
    return c.json({ success: false, message: 'Too many login attempts. Please try again later.' }, 429);
  }

  const body = await c.req.json()
    // Extend login schema to optionally include TOTP token
    const parsed = loginSchema.safeParse(body)

    if (!parsed.success) {
      return c.json({ success: false, errors: parsed.error.format() }, 400)
    }

    const { email, password } = parsed.data
    const normalizedEmail = email.toLowerCase().trim()
    const emailKey = `admin-login:failed:email:${normalizedEmail}`

    if (await isKeyRateLimited(emailKey, 5)) {
      return c.json({
        success: false,
        message: 'Too many failed login attempts for this account. Please try again later.'
      }, 429)
    }

    const admin = await findAdminByEmail(db, email)
    if (!admin) {
      await checkRateLimit(emailKey, 5, 15 * 60 * 1000)
      return c.json({ success: false, message: 'Invalid credentials' }, 401)
    }

    if (!admin.password) {
      await checkRateLimit(emailKey, 5, 15 * 60 * 1000)
      return c.json({ success: false, message: 'Invalid credentials' }, 401)
    }
    const isMatch = await Bun.password.verify(password, admin.password)
    if (!isMatch) {
      await checkRateLimit(emailKey, 5, 15 * 60 * 1000)
      return c.json({ success: false, message: 'Invalid credentials' }, 401)
    }

    // Check if user has 2FA enabled
    if (admin.two_factor_enabled) {
      const token = typeof body.token === 'string' ? body.token.trim() : '';
      const recoveryCode = typeof body.recoveryCode === 'string' ? body.recoveryCode.trim() : '';
      if (!token && !recoveryCode) {
        return c.json({
          success: true,
          requiresTotp: true,
          data: { userId: admin.id, email: admin.email }
        }, 200);
      }

      let twoFactorValid = false;
      if (token && admin.totp_secret) {
        twoFactorValid = verifyToken(admin.totp_secret, token);
      }

      if (!twoFactorValid && (recoveryCode || token)) {
        const candidate = recoveryCode || token;
        const consumed = consumeRecoveryCode(admin.recovery_codes, candidate);
        if (consumed.valid) {
          twoFactorValid = true;
          await updateRecoveryCodes(db, admin.id, consumed.remainingCodes);
        }
      }

      if (!twoFactorValid) {
        await checkRateLimit(emailKey, 5, 15 * 60 * 1000)
        return c.json({ success: false, message: 'Invalid two-factor authentication code' }, 401);
      }
    }

    // Clear failed attempts upon successful login
    await clearRateLimit(emailKey)

    // Generate unique JWT ID (jti) for token blacklist by jti
    const accessJti = crypto.randomUUID();
    const refreshJti = crypto.randomUUID();

    const tokenVersion = Number(admin.token_version ?? 0);

    const payload = {
      sub: admin.id,
      email: admin.email,
      role: admin.role,
      typ: 'access',
      ver: tokenVersion,
      exp: accessTokenExpUnix(),
      jti: accessJti // Unique ID for token blacklist by jti
    }
    const accessToken = await sign(payload, secretKey)

    const refreshPayload = {
      sub: admin.id,
      email: admin.email,
      role: admin.role,
      typ: 'refresh',
      ver: tokenVersion,
      exp: refreshTokenExpUnix(),
      jti: refreshJti // Unique ID for refresh token tracking/revocation
    }
    const refreshToken = await sign(refreshPayload, refreshSecretKey)

    setCookie(c, 'accessToken', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      maxAge: ACCESS_TOKEN_TTL_SEC,
      path: '/'
    })

    setCookie(c, 'refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      maxAge: REFRESH_TOKEN_TTL_SEC,
      path: '/'
    })

    return c.json({
      success: true,
      message: 'Login successful',
      data: {
        token: accessToken,
        role: admin.role,
        expiresIn: ACCESS_TOKEN_TTL_SEC,
      },
    })
})

auth.post('/google', async (c) => {
  // Rate limit SSO endpoint: max 5 requests per 15 minutes per IP (atomic, race-safe)
  // Key uses 'sso:' prefix to isolate from login counter (prevents DoS vector)
  const ssoIp = getClientIp(c)

  if (!(await checkRateLimit(`sso:${ssoIp}`, 5, 15 * 60 * 1000))) {
    return c.json({ success: false, message: 'Too many SSO attempts. Please try again later.' }, 429);
  }

  try {
    const body = await c.req.json();
    const { credential } = body;

    if (!credential) {
      return c.json({ success: false, message: 'Missing Google credential' }, 400);
    }

    // Verify Google ID token
    const googleUser = await verifyGoogleToken(credential);

    if (!googleUser) {
      return c.json({ success: false, message: 'Invalid Google token' }, 401);
    }

    // Look up admin by google_id or email
    let admin = await findAdminByGoogleOrEmail(db, googleUser.sub, googleUser.email);

    if (!admin) {
      // Check if SSO auto-register is allowed
      const ssoAllowed = await getSsoAutoRegisterSetting(db);

      if (ssoAllowed) {
        const allowedDomains = await getSsoAllowedDomains(db);
        if (!isEmailDomainAllowed(googleUser.email, allowedDomains)) {
          return c.json({
            success: false,
            message: 'Domain email tidak diizinkan untuk pendaftaran SSO otomatis. Hubungi admin.'
          }, 403);
        }

        // Auto-register new admin with viewer role
        const id = crypto.randomUUID();
        await createSsoAdmin(db, {
          id,
          email: googleUser.email,
          googleSub: googleUser.sub,
          name: googleUser.name,
          avatarUrl: googleUser.picture,
        });
        admin = { id, email: googleUser.email, role: 'viewer', token_version: 0 };
      } else {
        return c.json({
          success: false,
          message: 'Akun belum terdaftar. Hubungi admin untuk mendaftar.'
        }, 403);
      }
    }

    // Enforce 2FA if enabled for this admin (prevent Google SSO from bypassing TOTP)
    if (admin.two_factor_enabled) {
      const normalizedSsoEmail = (admin.email || googleUser.email).toLowerCase().trim();
      const ssoTotpKey = `admin-sso-totp:failed:email:${normalizedSsoEmail}`;
      if (await isKeyRateLimited(ssoTotpKey, 5)) {
        return c.json({
          success: false,
          message: 'Too many failed two-factor authentication attempts. Please try again later.'
        }, 429);
      }

      const totpToken = typeof body.token === 'string' ? body.token.trim() : '';
      const recoveryCode = typeof body.recoveryCode === 'string' ? body.recoveryCode.trim() : '';
      if (!totpToken && !recoveryCode) {
        return c.json({
          success: true,
          requiresTotp: true,
          data: { userId: admin.id, email: admin.email || googleUser.email }
        }, 200);
      }

      let twoFactorValid = false;
      if (totpToken && admin.totp_secret) {
        twoFactorValid = verifyToken(admin.totp_secret, totpToken);
      }

      if (!twoFactorValid && (recoveryCode || totpToken)) {
        const candidate = recoveryCode || totpToken;
        const consumed = consumeRecoveryCode(admin.recovery_codes, candidate);
        if (consumed.valid) {
          twoFactorValid = true;
          await updateRecoveryCodes(db, admin.id, consumed.remainingCodes);
        }
      }

      if (!twoFactorValid) {
        await checkRateLimit(ssoTotpKey, 5, 15 * 60 * 1000);
        return c.json({ success: false, message: 'Invalid two-factor authentication code' }, 401);
      }

      await clearRateLimit(ssoTotpKey);
    }

    if (!admin.google_id) {
      // Link Google account to existing admin (first Google login, after 2FA check)
      await linkGoogleAccount(db, admin.id, googleUser.sub, googleUser.name, googleUser.picture);
    }

    // Generate unique JWT IDs for token blacklist by jti
    const accessJti = crypto.randomUUID();
    const refreshJti = crypto.randomUUID();

    const tokenVersion = Number(admin.token_version ?? 0);

    // Issue JWT tokens (same as regular login) with jti claims
    const payload = {
      sub: admin.id,
      email: admin.email || googleUser.email,
      role: admin.role,
      typ: 'access',
      ver: tokenVersion,
      exp: accessTokenExpUnix(),
      jti: accessJti // Unique ID for token blacklist by jti
    };
    const accessToken = await sign(payload, secretKey);

    const refreshPayload = {
      sub: admin.id,
      email: admin.email || googleUser.email,
      role: admin.role,
      typ: 'refresh',
      ver: tokenVersion,
      exp: refreshTokenExpUnix(),
      jti: refreshJti // Unique ID for refresh token tracking/revocation
    };
    const refreshToken = await sign(refreshPayload, refreshSecretKey);

    setCookie(c, 'accessToken', accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      maxAge: ACCESS_TOKEN_TTL_SEC,
      path: '/'
    });

    setCookie(c, 'refreshToken', refreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      maxAge: REFRESH_TOKEN_TTL_SEC,
      path: '/'
    });

    return c.json({
      success: true,
      data: {
        token: accessToken,
        role: admin.role,
        name: googleUser.name,
        avatar: googleUser.picture,
        expiresIn: ACCESS_TOKEN_TTL_SEC,
      }
    });
  } catch (error) {
    console.error('Google SSO error:', error);
    return c.json({ success: false, message: 'Authentication failed' }, 500);
  }
})

auth.post('/refresh', async (c) => {
  // Rate limit refresh endpoint: max 30 requests per hour per IP (atomic, race-safe)
  // Key uses 'refresh:' prefix to isolate from login/SSO counters
  const refreshIp = getClientIp(c)

  if (!(await checkRateLimit(`refresh:${refreshIp}`, 30, 60 * 60 * 1000))) {
    return c.json({ success: false, message: 'Too many refresh attempts. Please try again later.' }, 429);
  }

  const refreshToken = getCookie(c, 'refreshToken')
  if (!refreshToken) {
    return c.json({ success: false, message: 'No refresh token' }, 401)
  }
  try {
    // Verify refresh token signature & expiration (HS256)
    const verifiedRefresh = await verify(refreshToken, refreshSecretKey, 'HS256');
    const tokenType = verifiedRefresh.typ;
    const refreshJti = typeof verifiedRefresh.jti === 'string' ? verifiedRefresh.jti.trim() : '';
    const adminId = typeof verifiedRefresh.sub === 'string' ? verifiedRefresh.sub.trim() : '';
    const tokenVersion = typeof verifiedRefresh.ver === 'number' ? verifiedRefresh.ver : 0;

    if (tokenType !== 'refresh' || !adminId || !refreshJti) {
      return c.json({ success: false, message: 'Invalid refresh token' }, 401);
    }

    // Check if this refresh token was already rotated/revoked (reuse detection)
    const isRevoked = await checkRefreshTokenRevoked(db, refreshJti);

    if (isRevoked) {
      // Token reuse detected — increment token_version to revoke all active sessions
      console.warn(`Token reuse detected for admin ${adminId}, revoking all sessions`);
      await revokeAllAdminRefreshTokens(db, adminId);
      deleteCookie(c, 'refreshToken', { path: '/' });
      return c.json({ success: false, message: 'Sesi tidak valid. Silakan login kembali.' }, 401);
    }

    const admin = await findAdminById(db, adminId)
    if (!admin) {
      return c.json({ success: false, message: 'User no longer exists or has been deactivated' }, 401)
    }

    const currentTokenVersion = Number(admin.token_version ?? 0);
    if (tokenVersion !== currentTokenVersion) {
      deleteCookie(c, 'refreshToken', { path: '/' });
      return c.json({ success: false, message: 'Sesi tidak valid. Silakan login kembali.' }, 401);
    }

    // Blacklist old refresh token immediately (rotation)
    const oldRefreshExpires = typeof verifiedRefresh.exp === 'number'
      ? verifiedRefresh.exp * 1000
      : Date.now() + REFRESH_TOKEN_TTL_SEC * 1000;
    await blacklistRefreshToken(db, refreshJti, adminId, oldRefreshExpires);

    // Generate new access and refresh tokens with fresh jti claims
    const newAccessJti = crypto.randomUUID();
    const newRefreshJti = crypto.randomUUID();

    const newPayload = {
      sub: admin.id,
      email: admin.email,
      role: admin.role,
      typ: 'access',
      ver: currentTokenVersion,
      exp: accessTokenExpUnix(),
      jti: newAccessJti
    }
    const newAccessToken = await sign(newPayload, secretKey)

    const newRefreshPayload = {
      sub: admin.id,
      email: admin.email,
      role: admin.role,
      typ: 'refresh',
      ver: currentTokenVersion,
      exp: refreshTokenExpUnix(),
      jti: newRefreshJti
    }
    const newRefreshToken = await sign(newRefreshPayload, refreshSecretKey)

    setCookie(c, 'accessToken', newAccessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      maxAge: ACCESS_TOKEN_TTL_SEC,
      path: '/'
    })

    // Set new refresh token in cookie
    setCookie(c, 'refreshToken', newRefreshToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Strict',
      maxAge: REFRESH_TOKEN_TTL_SEC,
      path: '/'
    })

    return c.json({
      success: true,
      data: { token: newAccessToken, expiresIn: ACCESS_TOKEN_TTL_SEC },
    })
  } catch (err) {
    console.error('Refresh error:', err);
    return c.json({ success: false, message: 'Invalid or expired refresh token' }, 401)
  }
})

auth.post('/logout', async (c) => {
  const authHeader = c.req.header('Authorization');
  const accessCookie = getCookie(c, 'accessToken');
  const accessTokenToRevoke =
    (authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : undefined) ||
    accessCookie;
  if (accessTokenToRevoke) {
    const token = accessTokenToRevoke;
    try {
      const decoded = decode(token);
      // Extract jti from payload for blacklist by jti_token
      const jti = decoded.payload?.jti as string;
      let exp = Date.now() + 60 * 60 * 1000;
      if (decoded.payload && decoded.payload.exp) {
        exp = (decoded.payload.exp as number) * 1000;
      }

      // Blacklist by jti_token instead of full JWT string
      // Skip insert if no jti available (e.g., token from old system without jti claim)
      if (jti) {
        await blacklistAccessToken(db, jti, exp);
      } else {
        console.warn('Token tanpa jti di logout — skip blacklist');
      }
    } catch (e) {
      // If decoding fails, log warning and skip blacklist
      console.warn('Failed to decode token for logout:', e);
    }
  }
  const refreshToken = getCookie(c, 'refreshToken');
  if (refreshToken) {
    try {
      const verifiedRefresh = await verify(refreshToken, refreshSecretKey, 'HS256');
      const refreshJti = typeof verifiedRefresh.jti === 'string' ? verifiedRefresh.jti.trim() : '';
      const adminId = typeof verifiedRefresh.sub === 'string' ? verifiedRefresh.sub.trim() : '';
      const refreshExp = typeof verifiedRefresh.exp === 'number'
        ? verifiedRefresh.exp * 1000
        : Date.now() + REFRESH_TOKEN_TTL_SEC * 1000;
      if (refreshJti && adminId) {
        await blacklistRefreshToken(db, refreshJti, adminId, refreshExp);
      }
    } catch (e) {
      console.warn('Failed to verify refresh token during admin logout:', e);
    }
  }
  deleteCookie(c, 'accessToken', { path: '/' })
  deleteCookie(c, 'refreshToken', { path: '/' })
  return c.json({ success: true, message: 'Logout successful' })
})

auth.get('/verify', async (c) => {
  return c.json({ success: true, message: 'Token is valid' })
})

// ---------------------------------------------------------------------------
// TOTP Two-Factor Authentication Endpoints
// ---------------------------------------------------------------------------

/** GET /api/v1/auth/totp/status — Get current user's 2FA status */
auth.get('/totp/status', async (c) => {
  const payload = c.get('jwtPayload') as { sub: string; email?: string } | undefined;
  if (!payload?.sub || !payload.email) {
    return c.json({ success: false, message: 'Unauthorized' }, 401);
  }

  try {
    const twoFactorEnabled = await getTotpStatus(db, payload.sub);

    return c.json({
      success: true,
      data: {
        twoFactorEnabled,
      }
    });
  } catch (error) {
    console.error('TOTP status error:', error);
    return c.json({ success: false, message: 'Failed to get TOTP status' }, 500);
  }
});

/** GET /api/v1/auth/totp/setup — Generate enrollment data for 2FA */
auth.get('/totp/setup', async (c) => {
  const payload = c.get('jwtPayload') as { sub: string; email?: string } | undefined;
  if (!payload?.sub || !payload.email) {
    return c.json({ success: false, message: 'Unauthorized' }, 401);
  }

  try {
    const existing = await getAdminTotpData(db, payload.sub);
    if (existing?.two_factor_enabled) {
      return c.json(
        {
          success: false,
          message: 'Two-factor authentication is already enabled. Disable 2FA first before setting up a new secret.',
        },
        409
      );
    }

    // Generate new secret and recovery codes
    const secret = generateSecret();
    const recoveryCodes = generateRecoveryCodes(8);

    // Store secret and hashed recovery codes in database (don't enable 2FA yet)
    await saveTotpSetup(db, payload.sub, secret, hashRecoveryCodes(recoveryCodes));

    // Return URI for QR code generation and the secret as fallback
    const uri = totpUrl(secret, payload.email);

    return c.json({
      success: true,
      data: {
        uri,
        secret,
        recoveryCodes // Show once! User should save these.
      }
    });
  } catch (error) {
    console.error('TOTP setup error:', error);
    return c.json({ success: false, message: 'Failed to generate TOTP setup data' }, 500);
  }
});

/** POST /api/v1/auth/totp/verify — Verify enrollment token and enable 2FA */
auth.post('/totp/verify', async (c) => {
  const payload = c.get('jwtPayload') as { sub: string; email?: string } | undefined;
  if (!payload?.sub || !payload.email) {
    return c.json({ success: false, message: 'Unauthorized' }, 401);
  }

  try {
    const body = await c.req.json();
    const { token } = body as { token?: string };

    if (!token) {
      return c.json({ success: false, message: 'Token is required' }, 400);
    }

    // Get stored secret for this user
    const admin = await getAdminTotpData(db, payload.sub);

    if (!admin?.totp_secret) {
      return c.json({ success: false, message: 'No TOTP setup found. Please start the enrollment process first.' }, 400);
    }

    // Verify token against stored secret
    const valid = verifyToken(admin.totp_secret, token);
    if (!valid) {
      return c.json({ success: false, message: 'Invalid verification code' }, 401);
    }

    // Enable 2FA
    await enableTotp(db, payload.sub);

    return c.json({ success: true, message: 'Two-factor authentication enabled successfully' });
  } catch (error) {
    console.error('TOTP verify error:', error);
    return c.json({ success: false, message: 'Failed to verify TOTP token' }, 500);
  }
});

/** POST /api/v1/auth/totp/disable — Disable 2FA using recovery code or current TOTP */
auth.post('/totp/disable', async (c) => {
  const payload = c.get('jwtPayload') as { sub: string; email?: string } | undefined;
  if (!payload?.sub || !payload.email) {
    return c.json({ success: false, message: 'Unauthorized' }, 401);
  }

  try {
    const body = await c.req.json();
    const { recoveryCode, token } = body as { recoveryCode?: string; token?: string };

    if (!recoveryCode && !token) {
      return c.json({ success: false, message: 'Either recovery code or TOTP token is required' }, 400);
    }

    // Get admin record with recovery codes and secret
    const admin = await getAdminTotpData(db, payload.sub);

    if (!admin?.totp_secret || !admin.recovery_codes) {
      return c.json({ success: false, message: 'Two-factor authentication is not enabled' }, 400);
    }

    let valid = false;

    // Try recovery code first (hashed JSON array stored in DB)
    if (recoveryCode && admin.recovery_codes.length > 0) {
      const consumed = consumeRecoveryCode(admin.recovery_codes, recoveryCode);
      if (consumed.valid) {
        valid = true;
        await updateRecoveryCodes(db, payload.sub, consumed.remainingCodes);
      }
    }

    // Try TOTP token if recovery code didn't work
    if (!valid && token) {
      valid = verifyToken(admin.totp_secret, token);
    }

    if (!valid) {
      return c.json({ success: false, message: 'Invalid recovery code or TOTP token' }, 401);
    }

    // Disable 2FA and clear all related data
    await disableTotp(db, payload.sub);

    return c.json({ success: true, message: 'Two-factor authentication disabled' });
  } catch (error) {
    console.error('TOTP disable error:', error);
    return c.json({ success: false, message: 'Failed to disable two-factor authentication' }, 500);
  }
});

/** POST /api/v1/auth/totp/recovery-codes — Regenerate recovery codes */
auth.post('/totp/recovery-codes', async (c) => {
  const payload = c.get('jwtPayload') as { sub: string; email?: string } | undefined;
  if (!payload?.sub || !payload.email) {
    return c.json({ success: false, message: 'Unauthorized' }, 401);
  }

  try {
    // Verify current TOTP token for security
    const admin = await getAdminTotpData(db, payload.sub);

    if (!admin?.totp_secret || !admin.two_factor_enabled) {
      return c.json({ success: false, message: 'Two-factor authentication is not enabled' }, 400);
    }

    const body = await c.req.json();
    const { token } = body as { token?: string };

    if (!token) {
      return c.json({ success: false, message: 'Current TOTP token is required to regenerate recovery codes' }, 400);
    }

    // Verify current TOTP token
    const valid = verifyToken(admin.totp_secret, token);
    if (!valid) {
      return c.json({ success: false, message: 'Invalid TOTP token' }, 401);
    }

    // Generate new recovery codes
    const newCodes = generateRecoveryCodes(8);

    // Store hashed recovery codes in database
    await updateRecoveryCodes(db, payload.sub, hashRecoveryCodes(newCodes));

    return c.json({ success: true, data: { recoveryCodes: newCodes } });
  } catch (error) {
    console.error('TOTP recovery codes error:', error);
    return c.json({ success: false, message: 'Failed to regenerate recovery codes' }, 500);
  }
});

export default auth
