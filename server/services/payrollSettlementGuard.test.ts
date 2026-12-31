import { describe, expect, test } from "bun:test";
import type { Db } from "../db";
import { ServiceError } from "./errors";
import {
  claimPayrollSettlement,
  finalizePayrollSettlement,
  getPayrollSettlementRecord,
  type PayrollSettlementType,
} from "./payrollSettlementGuard";

interface SettlementRow {
  id: string;
  settlement_type: PayrollSettlementType;
  period_month: string;
  transaction_date: string;
  total_amount: number;
  settled_count: number;
  journal_entry_id: string | null;
  created_by: string;
  created_at: string;
}

/**
 * In-memory mock implementing the UNIQUE(settlement_type, period_month) contract
 * of `payroll_settlements` so unit tests run deterministically without PostgreSQL.
 */
function createMockSettlementDb() {
  const rowsByKey = new Map<string, SettlementRow>();
  const rowsById = new Map<string, SettlementRow>();

  return {
    rowsByKey,
    rowsById,
    query(sql: string) {
      const normalized = sql.replace(/\s+/g, " ").trim().toUpperCase();
      return {
        async all<T>(): Promise<T[]> {
          return [];
        },
        async get<T>(...args: unknown[]): Promise<T | null> {
          if (normalized.startsWith("INSERT INTO PAYROLL_SETTLEMENTS")) {
            const [id, settlementType, periodMonth, transactionDate, createdBy] = args as [
              string,
              PayrollSettlementType,
              string,
              string,
              string,
            ];
            const key = `${settlementType}:${periodMonth}`;
            // Simulate async DB round-trip while enforcing atomic unique index check
            if (rowsByKey.has(key)) {
              await Promise.resolve();
              return null;
            }
            const row: SettlementRow = {
              id,
              settlement_type: settlementType,
              period_month: periodMonth,
              transaction_date: transactionDate,
              total_amount: 0,
              settled_count: 0,
              journal_entry_id: null,
              created_by: createdBy,
              created_at: new Date().toISOString(),
            };
            rowsByKey.set(key, row);
            rowsById.set(id, row);
            await Promise.resolve();
            return { id } as unknown as T;
          }

          if (normalized.startsWith("SELECT ID, TRANSACTION_DATE")) {
            const [settlementType, periodMonth] = args as [PayrollSettlementType, string];
            const row = rowsByKey.get(`${settlementType}:${periodMonth}`);
            return (row ?? null) as unknown as T | null;
          }

          throw new Error(`Unexpected get SQL: ${sql}`);
        },
        async run(...args: unknown[]): Promise<{ changes: number }> {
          if (normalized.startsWith("UPDATE PAYROLL_SETTLEMENTS")) {
            const [totalAmount, settledCount, journalEntryId, id] = args as [
              number,
              number,
              string | null,
              string,
            ];
            const row = rowsById.get(id);
            if (row) {
              row.total_amount = totalAmount;
              row.settled_count = settledCount;
              row.journal_entry_id = journalEntryId;
            }
            return { changes: row ? 1 : 0 };
          }
          throw new Error(`Unexpected run SQL: ${sql}`);
        },
      };
    },
  };
}

describe("payrollSettlementGuard (Issue #416)", () => {
  test("claims a period once and rejects duplicate settlement even with cross-month transactionDate", async () => {
    const db = createMockSettlementDb();

    const claim = await claimPayrollSettlement(db as unknown as Pick<Db, 'query'>, {
      settlementType: "savings_wajib",
      periodMonth: "2027-05",
      transactionDate: "2027-06-02",
      createdBy: "admin-1",
      duplicateErrorMessage: "Sudah disettle",
    });

    expect(claim.id).toBeTruthy();
    expect(claim.settlementType).toBe("savings_wajib");
    expect(claim.periodMonth).toBe("2027-05");

    await expect(
      claimPayrollSettlement(db as unknown as Pick<Db, 'query'>, {
        settlementType: "savings_wajib",
        periodMonth: "2027-05",
        transactionDate: "2027-05-31",
        createdBy: "admin-1",
        duplicateErrorMessage: "Sudah disettle",
      })
    ).rejects.toThrow(ServiceError);
  });

  test("allows concurrent settlement claims to succeed for exactly one caller", async () => {
    const db = createMockSettlementDb();

    const results = await Promise.allSettled([
      claimPayrollSettlement(db as unknown as Pick<Db, 'query'>, {
        settlementType: "savings_wajib",
        periodMonth: "2027-08",
        transactionDate: "2027-08-31",
        createdBy: "admin-1",
        duplicateErrorMessage: "Sudah disettle",
      }),
      claimPayrollSettlement(db as unknown as Pick<Db, 'query'>, {
        settlementType: "savings_wajib",
        periodMonth: "2027-08",
        transactionDate: "2027-08-31",
        createdBy: "admin-2",
        duplicateErrorMessage: "Sudah disettle",
      }),
    ]);

    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    expect(db.rowsByKey.size).toBe(1);
  });

  test("isolates settlement types and periods independently", async () => {
    const db = createMockSettlementDb();

    const savingsClaim = await claimPayrollSettlement(db as unknown as Pick<Db, 'query'>, {
      settlementType: "savings_wajib",
      periodMonth: "2027-05",
      transactionDate: "2027-05-31",
      createdBy: "admin-1",
      duplicateErrorMessage: "Dup savings",
    });

    const loanClaim = await claimPayrollSettlement(db as unknown as Pick<Db, 'query'>, {
      settlementType: "loan_installment",
      periodMonth: "2027-05",
      transactionDate: "2027-05-31",
      createdBy: "admin-1",
      duplicateErrorMessage: "Dup loan",
    });

    const nextMonthSavings = await claimPayrollSettlement(db as unknown as Pick<Db, 'query'>, {
      settlementType: "savings_wajib",
      periodMonth: "2027-06",
      transactionDate: "2027-06-30",
      createdBy: "admin-1",
      duplicateErrorMessage: "Dup savings next",
    });

    expect(savingsClaim.id).not.toBe(loanClaim.id);
    expect(savingsClaim.id).not.toBe(nextMonthSavings.id);
    expect(db.rowsByKey.size).toBe(3);
  });

  test("finalizePayrollSettlement persists totals and journalEntryId", async () => {
    const db = createMockSettlementDb();

    const claim = await claimPayrollSettlement(db as unknown as Pick<Db, 'query'>, {
      settlementType: "loan_installment",
      periodMonth: "2027-09",
      transactionDate: "2027-09-30",
      createdBy: "admin-1",
      duplicateErrorMessage: "Dup loan",
    });

    await finalizePayrollSettlement(db as unknown as Pick<Db, 'query'>, {
      id: claim.id,
      totalAmount: 1080000,
      settledCount: 2,
      journalEntryId: "je-123",
    });

    const record = await getPayrollSettlementRecord(db as unknown as Pick<Db, 'query'>, "loan_installment", "2027-09");
    expect(record).not.toBeNull();
    expect(record?.total_amount).toBe(1080000);
    expect(record?.settled_count).toBe(2);
    expect(record?.journal_entry_id).toBe("je-123");
  });
});
