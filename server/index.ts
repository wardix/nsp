import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { secureHeaders } from 'hono/secure-headers'
import db from './db'
import { authMiddleware, apiRateLimit } from './middleware'

import authRoutes from './routes/auth'
import membersRoutes from './routes/members'
import loansRoutes from './routes/loans'
import settingsRoutes from './routes/settings'
import shuRoutes from './routes/shu'
import statsRoutes from './routes/stats'
import adminsRoutes from './routes/admins'
import savingsRoutes from './routes/savings'
import cashflowRoutes from './routes/cashflow'
import nplRoutes from './routes/npl'
import reportsRoutes from './routes/reports'
import auditRoutes from './routes/audit'
import accountingRoutes from './routes/accounting'
import docsRoutes from './routes/docs'
import memberAuthRoutes from './routes/memberAuth'
import cronRoutes from './routes/cron'
import memberSelfServiceRoutes from './routes/memberSelfService'
import ewaRoutes from './routes/ewa'
import uploadRoutes from './routes/upload'
import lettersRoutes from './routes/letters'
import feedbacksRoutes from './routes/feedbacks'
import legalDocumentsRoutes from './routes/legalDocuments'
import agreementsRoutes from './routes/agreements'
import protectedFilesRoutes from './routes/protectedFiles'
import mobileRoutes from './mobile'
import { registerLegacyAuthAliases } from './lib/authLegacy'
import { resolveListenOptions } from './lib/listenOptions'

import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { ServiceError } from './services/errors'

const app = new Hono()

app.use('*', logger())

app.onError((err, c) => {
  if (err instanceof SyntaxError) {
    return c.json({ success: false, message: 'Invalid JSON payload' }, 400)
  }
  if (err instanceof ServiceError) {
    return c.json({ success: false, message: err.message }, err.status)
  }
  if (err instanceof HTTPException) {
    return c.json({ success: false, message: err.message }, err.status)
  }
  console.error(err)
  return c.json({ success: false, message: 'Internal Server Error' }, 500)
})

app.get('/health', async (c) => {
  try {
    await db.query("SELECT 1").get();
    return c.json({
      status: 'ok',
      database: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    return c.json({
      status: 'unhealthy',
      database: 'error',
      message: error instanceof Error ? error.message : String(error),
      uptime: process.uptime(),
      timestamp: new Date().toISOString()
    }, 500);
  }
})

app.use('*', secureHeaders({
  contentSecurityPolicy: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'unsafe-inline'", 'https://accounts.google.com'],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:', 'https://accounts.google.com', 'https://*.googleusercontent.com'],
    connectSrc: ["'self'", 'https://accounts.google.com'],
    frameSrc: ["'self'", 'https://accounts.google.com'],
  },
}))

const allowedOrigins = (process.env.CORS_ORIGIN || Bun.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map(o => o.trim());

app.use('/*', cors({
  origin: allowedOrigins,
  allowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true,
}))

const runCleanupTask = async (label: string, task: () => Promise<void>) => {
  try {
    await task();
  } catch (err) {
    console.error(`[Cleanup] ${label} failed:`, err);
  }
};

const cleanupTokenBlacklist = async () => {
  await runCleanupTask('token_blacklist', async () => {
    const now = Date.now();
    // Clean up expired access token blacklists (by jti_token)
    await db.run("DELETE FROM token_blacklist WHERE expires_at < ?", [now]);
  });
};

const tokenCleanupInterval = setInterval(cleanupTokenBlacklist, 60 * 60 * 1000); // 1 hour
if (typeof tokenCleanupInterval.unref === 'function') {
  tokenCleanupInterval.unref();
}

// Cleanup expired refresh tokens from refresh_token_blacklist
const cleanupRefreshTokenBlacklist = async () => {
  await runCleanupTask('refresh_token_blacklist', async () => {
    const now = Date.now();
    await db.run("DELETE FROM refresh_token_blacklist WHERE expires_at < ?", [now]);
  });
};

const refreshTokenCleanupInterval = setInterval(cleanupRefreshTokenBlacklist, 60 * 60 * 1000); // 1 hour
if (typeof refreshTokenCleanupInterval.unref === 'function') {
  refreshTokenCleanupInterval.unref();
}

const cleanupAttempts = async () => {
  await runCleanupTask('rate_limits', async () => {
    const now = Date.now();
    await db.run("DELETE FROM rate_limits WHERE reset_at < ?", [now]);
  });
};

const cleanupInterval = setInterval(cleanupAttempts, 15 * 60 * 1000); // run every 15 minutes
if (typeof cleanupInterval.unref === 'function') {
  cleanupInterval.unref();
}

let isShuttingDown = false;
const shutdown = async (signal: string, exit: (code: number) => void = process.exit) => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Received ${signal}, shutting down gracefully...`);
  clearInterval(tokenCleanupInterval);
  clearInterval(refreshTokenCleanupInterval);
  clearInterval(cleanupInterval);
  try {
    await db.close();
  } catch (err) {
    console.error('[Shutdown] Error closing database:', err);
  } finally {
    if (exit !== process.exit) {
      isShuttingDown = false;
    }
  }
  exit(0);
};

process.on('SIGTERM', () => {
  void shutdown('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdown('SIGINT');
});

export const _test = {
  cleanupAttempts,
  cleanupTokenBlacklist,
  cleanupRefreshTokenBlacklist,
  shutdown,
};

app.use('/api/v1/*', authMiddleware)

// Optional global API rate limiting (disabled by default, enable via GLOBAL_API_RATE_LIMIT=true)
// When behind nginx reverse proxy with rate limiting, this can be disabled
app.use('/api/v1/*', apiRateLimit)

const apiRoutes = new Hono()
  .route('/auth', authRoutes)
  .route('/cron', cronRoutes)
  .route('/member-auth', memberAuthRoutes)
  .route('/portal', memberSelfServiceRoutes)
  .route('/members', membersRoutes)
  .route('/loans', loansRoutes)
  .route('/settings', settingsRoutes)
  .route('/shu', shuRoutes)
  .route('/stats', statsRoutes)
  .route('/admins', adminsRoutes)
  .route('/savings', savingsRoutes)
  .route('/cashflow', cashflowRoutes)
  .route('/npl', nplRoutes)
  .route('/reports', reportsRoutes)
  .route('/audit-logs', auditRoutes)
  .route('/accounting', accountingRoutes)
  .route('/ewa', ewaRoutes)
  .route('/upload', uploadRoutes)
  .route('/letters', lettersRoutes)
  .route('/feedbacks', feedbacksRoutes)
  .route('/documents', legalDocumentsRoutes)
  .route('/agreements', agreementsRoutes)

app.route('/api/v1', apiRoutes)
registerLegacyAuthAliases(app)
app.route('/api', mobileRoutes)

// Protect sensitive uploads (loans attachments, savings deposit proofs, feedback screenshots) with auth & IDOR check
app.route('/uploads', protectedFilesRoutes)

// OpenAPI spec + Swagger UI (available in dev/test/staging)
app.route('/', docsRoutes)

export type { AppContractType as AppType } from './openapi'

const { port, hostname } = resolveListenOptions({
  PORT: process.env.PORT ?? Bun.env.PORT,
  HOST: process.env.HOST ?? Bun.env.HOST,
})
const displayHost = hostname || 'localhost'

console.log(`Hono server running on http://${displayHost}:${port}`)
const isProduction = (process.env.NODE_ENV || Bun.env.NODE_ENV) === 'production'
console.log(
  isProduction
    ? `Started production server on ${hostname ? `${hostname}:` : 'port '}${port}`
    : `Started development server: http://${displayHost}:${port}`
)

export { app }
export default {
  port,
  ...(hostname ? { hostname } : {}),
  fetch: app.fetch,
}
