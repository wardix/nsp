import type { Migration } from "./types";

/**
 * Migration 0058: Add payroll_settlements idempotency table and transactions.payroll_period (#416)
 *
 * Guarantees at the database level that each payroll settlement type (savings_wajib,
 * loan_installment) can only be settled once per period_month (YYYY-MM), preventing
 * double-crediting from cross-month transaction dates or concurrent requests.
 */
export function createAddPayrollSettlementsMigration(db: {
  run: (q: string, args?: unknown[]) => Promise<void>;
}): Migration {
  return {
    name: "0058_add_payroll_settlements",
    async up() {
      await db.run(`
        CREATE TABLE IF NOT EXISTS payroll_settlements (
          id TEXT PRIMARY KEY,
          settlement_type VARCHAR(40) NOT NULL,
          period_month VARCHAR(7) NOT NULL,
          transaction_date DATE NOT NULL,
          total_amount BIGINT NOT NULL DEFAULT 0,
          settled_count INTEGER NOT NULL DEFAULT 0,
          journal_entry_id TEXT,
          created_by TEXT,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
          UNIQUE (settlement_type, period_month)
        )
      `);

      await db.run(`
        ALTER TABLE transactions
        ADD COLUMN IF NOT EXISTS payroll_period VARCHAR(7)
      `);

      await db.run(`
        CREATE INDEX IF NOT EXISTS idx_transactions_payroll_period
        ON transactions (type, payroll_period, memberId)
        WHERE payroll_period IS NOT NULL
      `);
    },
  };
}
