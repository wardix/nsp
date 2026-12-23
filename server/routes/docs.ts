import { Hono, type Context, type Next } from 'hono'
import { registerOpenApiDocumentation } from '../openapi'
import { authMiddleware, requireAdmin } from '../middleware'
import type { AppVariables } from '../types/auth'

const docs = new Hono<{ Variables: AppVariables }>()

const DOC_PATHS = ['/openapi.json', '/openapi.yaml', '/doc', '/swagger'] as const

const isProductionEnv = () => (process.env.NODE_ENV || Bun.env.NODE_ENV) === 'production'

const docsAuthGuard = async (c: Context<{ Variables: AppVariables }>, next: Next) => {
  if (!isProductionEnv()) {
    return next()
  }
  return authMiddleware(c, next)
}

const docsAdminGuard = async (c: Context<{ Variables: AppVariables }>, next: Next) => {
  if (!isProductionEnv()) {
    return next()
  }
  return requireAdmin(c, next)
}

for (const path of DOC_PATHS) {
  docs.use(path, docsAuthGuard, docsAdminGuard)
}

// Mount /openapi.json, /openapi.yaml, /doc, and /swagger
registerOpenApiDocumentation(docs)

export default docs
