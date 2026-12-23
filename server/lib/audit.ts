import type { Context } from 'hono';
import { getConnInfo } from 'hono/bun';
import type { AppVariables, JwtPayload } from '../types/auth';

/**
 * Audit log helper for recording sensitive admin operations.
 * All mutations should call audit() after successful write to maintain an immutable trail.
 */

export type AuditAction =
  | 'create_admin'
  | 'update_admin'
  | 'delete_admin'
  | 'create_loan'
  | 'pre_approve_loan'
  | 'approve_loan'
  | 'reject_loan'
  | 'create_member'
  | 'update_member'
  | 'delete_member'
  | 'update_savings'
  | 'update_settings'
  | 'close_shu'
  | 'reopen_shu'
  | 'create_payment'
  | 'update_payment'
  | 'delete_payment'
  | 'update_loan_disbursement'
  | 'regenerate_loan_schedule'
  | 'replace_loan_schedule'
  | 'create_expense'
  | 'update_expense'
  | 'delete_expense'
  | 'archive_loan'
  | 'archive_member'
  | 'create_account'
  | 'create_journal'
  | 'reverse_journal'
  | 'delete_journal'
  | 'disburse_ewa'
  | 'reject_ewa'
  | 'create_company_employee'
  | 'import_company_employees'
  | 'settle_ewa_payroll'
  | 'update_ewa_fee_tiers'
  | 'settle_loan_payroll'
  | 'settle_savings_payroll_wajib'
  | 'create_letter'
  | 'update_letter'
  | 'delete_letter'
  | 'create_legal_document'
  | 'update_legal_document'
  | 'delete_legal_document'
  | 'create_agreement'
  | 'update_agreement'
  | 'delete_agreement'
  | 'approve_savings_withdrawal'
  | 'reject_savings_withdrawal'
  | 'approve_savings_deposit'
  | 'reject_savings_deposit'
  | 'add_loan_attachment'
  | 'delete_loan_attachment'
  | 'early_settle_loan'
  | 'approve_early_settlement_request'
  | 'reject_early_settlement_request';

export interface AuditRecord {
  actor: string;        // admin email who performed the action
  action: AuditAction;
  entity: string;       // table/entity name (e.g. "loans", "settings")
  entityId?: string | null;    // specific record id (NULL for bulk actions)
  before?: Record<string, unknown>;  // previous state snapshot
  after?: Record<string, unknown>;   // new state snapshot
  ip?: string;          // client IP from request headers
}

/** Known sensitive field names to redact from audit snapshots. */
const SENSITIVE_KEYS = ['password', 'newpassword', 'currentpassword', 'secret'];

function sanitize(obj: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!obj) return obj;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SENSITIVE_KEYS.includes(k.toLowerCase()) ? '***REDACTED***' : v;
  }
  return out;
}

interface AuditDb {
  run: (q: string, args?: unknown[]) => Promise<void>;
}

export async function audit(db: AuditDb, record: AuditRecord): Promise<void> {
  const cleanBefore = sanitize(record.before);
  const cleanAfter = sanitize(record.after);

  await db.run(
    `INSERT INTO audit_logs (id, actor, action, entity, entity_id, before, after, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
    [
      crypto.randomUUID(),
      record.actor,
      record.action,
      record.entity,
      record.entityId ?? null,
      cleanBefore ? JSON.stringify(cleanBefore) : null,
      cleanAfter ? JSON.stringify(cleanAfter) : null,
      record.ip ?? null,
    ]
  );
}

/** Extract JWT payload from Hono context (typed). */
export function getJwtPayload(c: Context<{ Variables: AppVariables }> | Context): JwtPayload | undefined {
  return c.get('jwtPayload') as JwtPayload | undefined;
}

/** Extract actor email from JWT payload stored on the Hono context. */
export function getActor(c: Context): string {
  return getJwtPayload(c)?.email || 'system';
}

/**
 * Extract client IP safely behind a reverse proxy.
 * Uses the rightmost untrusted hop in X-Forwarded-For (controlled by TRUSTED_PROXY_COUNT, default 1)
 * so clients cannot spoof arbitrary leftmost X-Forwarded-For values to bypass rate limiting.
 */
export function getClientIp(c: Context): string {
  const rawTrustCount = process.env.TRUSTED_PROXY_COUNT ?? Bun.env.TRUSTED_PROXY_COUNT;
  const parsedCount = rawTrustCount !== undefined ? Number.parseInt(rawTrustCount, 10) : 1;
  const trustedProxyCount = Number.isFinite(parsedCount) && parsedCount >= 0 ? parsedCount : 1;

  if (trustedProxyCount > 0) {
    const xff = c.req.header('x-forwarded-for');
    if (xff) {
      const hops = xff
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
      if (hops.length > 0) {
        const clientIndex = Math.max(0, hops.length - trustedProxyCount);
        return hops[clientIndex];
      }
    }

    const realIp = c.req.header('x-real-ip')?.trim();
    if (realIp) {
      return realIp;
    }
  }

  try {
    return getConnInfo(c).remote?.address || 'unknown';
  } catch {
    return 'unknown';
  }
}
