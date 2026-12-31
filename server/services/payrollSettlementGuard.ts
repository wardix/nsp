import type { Db } from "../db";
import { ServiceError } from "./errors";

export type PayrollSettlementType = "savings_wajib" | "loan_installment";

export interface PayrollSettlementClaim {
  id: string;
  settlementType: PayrollSettlementType;
  periodMonth: string;
}

/**
 * Atomically claims a payroll settlement slot for `(settlementType, periodMonth)`
 * inside an active database transaction.
 *
 * Uses `INSERT ... ON CONFLICT (settlement_type, period_month) DO NOTHING RETURNING id`
 * so PostgreSQL serializes concurrent callers on the unique index and rejects any
 * duplicate settlement for the same period—regardless of `transactionDate`.
 *
 * If the surrounding transaction rolls back (e.g. validation error or empty period),
 * the claimed row is automatically rolled back as well.
 */
export async function claimPayrollSettlement(
  database: Pick<Db, "query">,
  params: {
    settlementType: PayrollSettlementType;
    periodMonth: string;
    transactionDate: string;
    createdBy?: string | null;
    duplicateErrorMessage: string;
  }
): Promise<PayrollSettlementClaim> {
  const settlementId = crypto.randomUUID();
  const inserted = await database
    .query(`
      INSERT INTO payroll_settlements (
        id,
        settlement_type,
        period_month,
        transaction_date,
        total_amount,
        settled_count,
        created_by
      )
      VALUES (?, ?, ?, ?, 0, 0, ?)
      ON CONFLICT (settlement_type, period_month) DO NOTHING
      RETURNING id
    `)
    .get<{ id: string }>(
      settlementId,
      params.settlementType,
      params.periodMonth,
      params.transactionDate,
      params.createdBy || "System"
    );

  if (!inserted?.id) {
    throw new ServiceError(params.duplicateErrorMessage, 400);
  }

  return {
    id: inserted.id,
    settlementType: params.settlementType,
    periodMonth: params.periodMonth,
  };
}

/**
 * Updates a claimed payroll settlement record with final settled totals and journal reference
 * before the surrounding transaction commits.
 */
export async function finalizePayrollSettlement(
  database: Pick<Db, "query">,
  params: {
    id: string;
    totalAmount: number;
    settledCount: number;
    journalEntryId: string | null;
  }
): Promise<void> {
  await database
    .query(`
      UPDATE payroll_settlements
      SET total_amount = ?,
          settled_count = ?,
          journal_entry_id = ?
      WHERE id = ?
    `)
    .run(params.totalAmount, params.settledCount, params.journalEntryId, params.id);
}

/**
 * Looks up an existing payroll settlement record for a given type and period.
 */
export async function getPayrollSettlementRecord(
  database: Pick<Db, "query">,
  settlementType: PayrollSettlementType,
  periodMonth: string
): Promise<{
  id: string;
  transaction_date: string;
  total_amount: number;
  settled_count: number;
  journal_entry_id: string | null;
  created_at: string;
} | null> {
  const row = await database
    .query(`
      SELECT id, transaction_date, total_amount, settled_count, journal_entry_id, created_at
      FROM payroll_settlements
      WHERE settlement_type = ? AND period_month = ?
      LIMIT 1
    `)
    .get<{
      id: string;
      transaction_date: string;
      total_amount: number;
      settled_count: number;
      journal_entry_id: string | null;
      created_at: string;
    }>(settlementType, periodMonth);

  return row ?? null;
}
