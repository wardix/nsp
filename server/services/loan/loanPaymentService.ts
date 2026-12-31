import type { Db } from "../../db";
import type { LoanRow, LoanScheduleRow, LoanPaymentRow } from "../../db/entities";
import { resolveCalendarDateIso } from "../../lib/dates";
import { ServiceError } from "../errors";
import { recordAutoJournal, reverseJournalEntry } from "../accountingService";
import {
  claimPayrollSettlement,
  finalizePayrollSettlement,
} from "../payrollSettlementGuard";
import {
  calculateMaxPayableLoanAmount,
  calculateScheduleRemainingSplit,
  calculateScheduleRemainingWithLateFee,
  getPaymentTolerance,
  simulateLoanPaymentAllocations,
  type PaymentAllocationBreakdown,
} from "../../lib/calculations";
import { resolveLoanTotalAmount } from "./loanHelpers";
import {
  assertLoanCanAcceptPayment,
  calculatePaymentPrincipalInterestSplit,
  PAYABLE_LOAN_STATUSES,
  type SchedulePaidSnapshot,
} from "./loanPaymentGuards";

export {
  assertLoanCanAcceptPayment,
  calculatePaymentPrincipalInterestSplit,
  PAYABLE_LOAN_STATUSES,
  type SchedulePaidSnapshot,
};

export type RecordPaymentInput = {
  amount: number;
  method: string;
  /** Optional backdated payment date as YYYY-MM-DD */
  paymentDate?: string;
};

export type UpdatePaymentInput = {
  amount?: number;
  method?: string;
  /** Optional backdated payment date as YYYY-MM-DD */
  paymentDate?: string;
};

type PaymentRow = {
  id: string;
  loanId: string;
  amount: number;
  paymentDate: string;
  method: string;
  paymentType?: string | null;
};

async function getDendaPercent(database: Db): Promise<number> {
  const dendaSetting = await database
    .query("SELECT value FROM settings WHERE key = 'denda'")
    .get<{ value: string }>();
  return parseFloat(dendaSetting?.value || "0") || 0;
}

export async function reverseLoanPaymentJournals(
  database: Db,
  paymentId: string
): Promise<string[]> {
  const activeEntries = await database
    .query(
      `SELECT je.id
       FROM journal_entries je
       WHERE je.reference_type = 'loan_payment'
         AND je.reference_id = ?
         AND NOT EXISTS (
           SELECT 1
           FROM journal_entries r
           WHERE r.reference_type = 'reversal_of'
             AND r.reference_id = je.id::text
         )`
    )
    .all<{ id: string }>(paymentId);

  const reversalIds: string[] = [];
  for (const entry of activeEntries) {
    const reversalId = await reverseJournalEntry(database, entry.id, null);
    reversalIds.push(reversalId);
  }
  return reversalIds;
}

/**
 * Reset schedule allocations and re-apply all payments in chronological order.
 * Uses the unified waterfall allocation engine (denda -> bunga -> pokok) so
 * subledger schedules and accounting journals stay strictly consistent.
 */
export async function rebuildLoanPaymentAllocations(
  database: Db,
  loanId: string,
  excludePaymentId?: string
): Promise<Map<string, PaymentAllocationBreakdown>> {
  const loan = await database.query("SELECT * FROM loans WHERE id = ?").get<LoanRow>(loanId);
  if (!loan) {
    throw new ServiceError("Loan not found", 404);
  }

  // Early settled loans must preserve their settled state and waived interest
  if (loan.earlySettledAt) {
    return new Map();
  }

  // Reset loan status away from Lunas/Macet while rebuilding (unless no schedule and unpaid)
  if (loan.status === "Lunas" || loan.status === "Macet") {
    await database.run(`UPDATE loans SET status = 'Disetujui', paidInstallments = 0 WHERE id = ?`, [loanId]);
  } else {
    await database.run(`UPDATE loans SET paidInstallments = 0 WHERE id = ?`, [loanId]);
  }

  const schedules = await database
    .query(
      `SELECT id, installmentNo, dueDate, principalAmount, interestAmount, lateFee
       FROM loan_schedules
       WHERE loanId = ?
       ORDER BY installmentNo ASC`
    )
    .all<LoanScheduleRow>(loanId);

  const allPayments = await database
    .query(
      `SELECT id, loanId, amount, paymentDate, method, paymentType FROM loan_payments
       WHERE loanId = ?
       ORDER BY paymentDate ASC, id ASC`
    )
    .all<PaymentRow>(loanId);

  const payments = excludePaymentId
    ? allPayments.filter((p) => p.id !== excludePaymentId)
    : allPayments;

  const totalAmount = await resolveLoanTotalAmount(database, loan);
  const dendaPercent = await getDendaPercent(database);
  const tolerance = getPaymentTolerance();

  const { schedules: simulatedSchedules, paymentAllocations, totalAssessedLateFee } =
    simulateLoanPaymentAllocations(schedules, payments, { dendaPercent, tolerance });

  for (const state of simulatedSchedules) {
    await database.run(
      `UPDATE loan_schedules
       SET paidAmount = ?, lateFee = ?, status = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [state.paidAmount, state.lateFee, state.status, state.id]
    );
  }

  const totalPaid = payments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
  const paidInstallmentCount = simulatedSchedules.filter((s) => s.status === "Paid").length;

  await database.run(`UPDATE loans SET paidInstallments = ? WHERE id = ?`, [
    paidInstallmentCount,
    loanId,
  ]);

  if (simulatedSchedules.length > 0) {
    const remainingPending = simulatedSchedules.filter((s) => s.status !== "Paid").length;

    if (remainingPending === 0 && payments.length > 0) {
      await database.run(`UPDATE loans SET status = 'Lunas', paidInstallments = totalInstallments WHERE id = ?`, [
        loanId,
      ]);
    } else {
      // Mark overdue installments
      const now = new Date();
      const overdue = await database
        .query(
          `SELECT dueDate FROM loan_schedules
           WHERE loanId = ? AND status = 'Pending' AND dueDate < CURRENT_DATE
           ORDER BY dueDate ASC LIMIT 1`
        )
        .get<{ dueDate: string }>(loanId);

      if (overdue?.dueDate) {
        const dpd = Math.floor(
          (now.getTime() - new Date(overdue.dueDate).getTime()) / (1000 * 60 * 60 * 24)
        );
        if (dpd >= 90) {
          await database.run(`UPDATE loans SET status = 'Macet' WHERE id = ?`, [loanId]);
        }
        await database.run(
          `UPDATE loan_schedules SET status = 'Late', updatedAt = CURRENT_TIMESTAMP
           WHERE loanId = ? AND status = 'Pending' AND dueDate < CURRENT_DATE`,
          [loanId]
        );
      } else if (loan.status === "Lunas" || loan.status === "Macet") {
        // already reset to Disetujui above when rebuilding
      } else if (payments.length > 0 && (totalAmount + totalAssessedLateFee - totalPaid) > tolerance) {
        await database.run(`UPDATE loans SET status = 'Disetujui' WHERE id = ? AND status = 'Lunas'`, [loanId]);
      }
    }
  } else if ((totalAmount - totalPaid) <= tolerance && payments.length > 0) {
    await database.run(`UPDATE loans SET status = 'Lunas' WHERE id = ?`, [loanId]);
  } else if (loan.status === "Lunas" && (totalAmount - totalPaid) > tolerance) {
    await database.run(`UPDATE loans SET status = 'Disetujui' WHERE id = ?`, [loanId]);
  }

  return paymentAllocations;
}

export async function recordLoanPayment(
  database: Db,
  loanId: string,
  input: RecordPaymentInput
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  const paymentDate = resolveCalendarDateIso(input.paymentDate);

  await database.transaction(async () => {
    const loan = await database.query(`
      SELECT l.*, COALESCE(m.name, l.name) as borrower_name 
      FROM loans l
      LEFT JOIN members m ON l.memberId = m.id
      WHERE l.id = ? AND l.deletedAt IS NULL FOR UPDATE OF l
    `).get(loanId) as (LoanRow & { borrower_name: string }) | null;
    assertLoanCanAcceptPayment(loan);

    const baseTotalAmount = await resolveLoanTotalAmount(database, loan);
    const existingSchedules = await database
      .query(
        `SELECT id, installmentNo, dueDate, principalAmount, interestAmount, lateFee
         FROM loan_schedules
         WHERE loanId = ?
         ORDER BY installmentNo ASC`
      )
      .all<LoanScheduleRow>(loanId);

    const existingPayments = await database
      .query(
        `SELECT id, loanId, amount, paymentDate, method, paymentType
         FROM loan_payments
         WHERE loanId = ?
         ORDER BY paymentDate ASC, id ASC`
      )
      .all<PaymentRow>(loanId);

    const paid = existingPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const dendaPercent = await getDendaPercent(database);
    const { maxPayableAmount } = calculateMaxPayableLoanAmount(
      existingSchedules,
      existingPayments,
      {
        baseTotalAmount,
        dendaPercent,
        asOfDate: paymentDate,
        tolerance: getPaymentTolerance(),
      }
    );

    if (paid + input.amount > maxPayableAmount) {
      throw new ServiceError("Total pembayaran melebihi jumlah pinjaman");
    }

    await database
      .prepare(
        `INSERT INTO loan_payments (id, loanId, amount, paymentDate, method)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(id, loanId, input.amount, paymentDate, input.method);

    const paymentAllocations = await rebuildLoanPaymentAllocations(database, loanId);

    // Otomatisasi Jurnal menggunakan hasil alokasi denda -> bunga -> pokok yang sama dengan subledger
    const kasCode = input.method === 'Cash' ? '11101' : '11102';
    let principalPaid = 0;
    let interestPaid = 0;
    let lateFeePaid = 0;

    const breakdown = paymentAllocations.get(id);
    if (existingSchedules.length > 0 && breakdown) {
      lateFeePaid = breakdown.lateFeePaid;
      interestPaid = breakdown.interestPaid;
      principalPaid = breakdown.principalPaid + breakdown.unallocated;
    } else {
      const principalRatio = baseTotalAmount > 0 ? Number(loan.amount) / baseTotalAmount : 1;
      principalPaid = Math.round(input.amount * principalRatio);
      interestPaid = input.amount - principalPaid;
    }

    const journalLines: Array<{ account_code: string; debit?: number; credit?: number }> = [
      { account_code: kasCode, debit: input.amount }, // Kas Masuk
    ];
    if (principalPaid > 0) {
      journalLines.push({ account_code: '11201', credit: principalPaid }); // Piutang Berkurang
    }
    if (interestPaid > 0) {
      journalLines.push({ account_code: '41101', credit: interestPaid }); // Pendapatan Bunga
    }
    if (lateFeePaid > 0) {
      journalLines.push({ account_code: '42102', credit: lateFeePaid }); // Pendapatan Denda
    }

    // Fail-fast auto journal for loan payment
    await recordAutoJournal({
      transaction_date: paymentDate,
      description: `Pembayaran Cicilan Pinjaman — ${loan.borrower_name}`,
      reference_type: 'loan_payment',
      reference_id: id,
      lines: journalLines,
    });
  })();

  return { id };
}


export async function updateLoanPayment(
  database: Db,
  loanId: string,
  paymentId: string,
  input: UpdatePaymentInput
): Promise<{ before: PaymentRow; after: PaymentRow }> {
  let before: PaymentRow | null = null;
  let after: PaymentRow | null = null;

  await database.transaction(async () => {
    const loan = await database.query(`
      SELECT l.*, COALESCE(m.name, l.name) as borrower_name
      FROM loans l
      LEFT JOIN members m ON l.memberId = m.id
      WHERE l.id = ? AND l.deletedAt IS NULL FOR UPDATE OF l
    `).get(loanId) as (LoanRow & { borrower_name: string }) | null;
    if (!loan) {
      throw new ServiceError("Loan not found", 404);
    }
    if (loan.earlySettledAt) {
      throw new ServiceError("Pembayaran tidak dapat diubah karena pinjaman telah dilunasi dipercepat", 400);
    }

    const existing = await database
      .query("SELECT id, loanId, amount, paymentDate, method FROM loan_payments WHERE id = ? AND loanId = ?")
      .get<PaymentRow>(paymentId, loanId);

    if (!existing) {
      throw new ServiceError("Pembayaran tidak ditemukan", 404);
    }
    before = existing;

    const nextAmount = input.amount != null ? Number(input.amount) : Number(existing.amount);
    if (!Number.isFinite(nextAmount) || nextAmount <= 0) {
      throw new ServiceError("Nominal pembayaran harus lebih dari 0", 400);
    }

    const nextMethod = input.method?.trim() || existing.method;
    const nextPaymentDate = input.paymentDate
      ? resolveCalendarDateIso(input.paymentDate)
      : existing.paymentDate;

    const baseTotalAmount = await resolveLoanTotalAmount(database, loan);
    const existingSchedules = await database
      .query(
        `SELECT id, installmentNo, dueDate, principalAmount, interestAmount, lateFee
         FROM loan_schedules
         WHERE loanId = ?
         ORDER BY installmentNo ASC`
      )
      .all<LoanScheduleRow>(loanId);

    const otherPayments = await database
      .query(
        `SELECT id, loanId, amount, paymentDate, method, paymentType
         FROM loan_payments
         WHERE loanId = ? AND id != ?
         ORDER BY paymentDate ASC, id ASC`
      )
      .all<PaymentRow>(loanId, paymentId);

    const otherPaid = otherPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const dendaPercent = await getDendaPercent(database);
    const { maxPayableAmount } = calculateMaxPayableLoanAmount(
      existingSchedules,
      otherPayments,
      {
        baseTotalAmount,
        dendaPercent,
        asOfDate: nextPaymentDate,
        tolerance: getPaymentTolerance(),
      }
    );

    if (otherPaid + nextAmount > maxPayableAmount) {
      throw new ServiceError("Total pembayaran melebihi jumlah pinjaman", 400);
    }

    // Reverse previous unreversed journal entry before booking updated journal
    await reverseLoanPaymentJournals(database, paymentId);

    await database.run(
      `UPDATE loan_payments SET amount = ?, paymentDate = ?, method = ? WHERE id = ? AND loanId = ?`,
      [nextAmount, nextPaymentDate, nextMethod, paymentId, loanId]
    );

    const paymentAllocations = await rebuildLoanPaymentAllocations(database, loanId);

    const kasCode = nextMethod === 'Cash' ? '11101' : '11102';
    let principalPaid = 0;
    let interestPaid = 0;
    let lateFeePaid = 0;

    const breakdown = paymentAllocations.get(paymentId);
    if (existingSchedules.length > 0 && breakdown) {
      lateFeePaid = breakdown.lateFeePaid;
      interestPaid = breakdown.interestPaid;
      principalPaid = breakdown.principalPaid + breakdown.unallocated;
    } else {
      const principalRatio = baseTotalAmount > 0 ? Number(loan.amount) / baseTotalAmount : 1;
      principalPaid = Math.round(nextAmount * principalRatio);
      interestPaid = nextAmount - principalPaid;
    }

    const journalLines: Array<{ account_code: string; debit?: number; credit?: number }> = [
      { account_code: kasCode, debit: nextAmount },
    ];
    if (principalPaid > 0) {
      journalLines.push({ account_code: '11201', credit: principalPaid });
    }
    if (interestPaid > 0) {
      journalLines.push({ account_code: '41101', credit: interestPaid });
    }
    if (lateFeePaid > 0) {
      journalLines.push({ account_code: '42102', credit: lateFeePaid });
    }

    await recordAutoJournal({
      transaction_date: nextPaymentDate,
      description: `Pembayaran Cicilan Pinjaman — ${loan.borrower_name}`,
      reference_type: 'loan_payment',
      reference_id: paymentId,
      lines: journalLines,
    });

    after = await database
      .query("SELECT id, loanId, amount, paymentDate, method FROM loan_payments WHERE id = ?")
      .get<PaymentRow>(paymentId);
  })();

  if (!before || !after) {
    throw new ServiceError("Pembayaran tidak ditemukan", 404);
  }
  return { before, after };
}

export async function deleteLoanPayment(
  database: Db,
  loanId: string,
  paymentId: string
): Promise<{ before: PaymentRow }> {
  let before: PaymentRow | null = null;

  await database.transaction(async () => {
    const loan = await database
      .query("SELECT * FROM loans WHERE id = ? AND deletedAt IS NULL FOR UPDATE")
      .get<LoanRow>(loanId);
    if (!loan) {
      throw new ServiceError("Loan not found", 404);
    }
    if (loan.earlySettledAt) {
      throw new ServiceError("Pembayaran tidak dapat dihapus karena pinjaman telah dilunasi dipercepat", 400);
    }

    const existing = await database
      .query("SELECT id, loanId, amount, paymentDate, method FROM loan_payments WHERE id = ? AND loanId = ?")
      .get<PaymentRow>(paymentId, loanId);

    if (!existing) {
      throw new ServiceError("Pembayaran tidak ditemukan", 404);
    }
    before = existing;

    // Reverse unreversed journal entry atomically within the same transaction
    await reverseLoanPaymentJournals(database, paymentId);

    await database.run(`DELETE FROM loan_payments WHERE id = ? AND loanId = ?`, [paymentId, loanId]);
    await rebuildLoanPaymentAllocations(database, loanId);
  })();

  if (!before) {
    throw new ServiceError("Pembayaran tidak ditemukan", 404);
  }
  return { before };
}

/**
 * Update pencairan / disbursement date for an already-approved loan.
 * Aligns approvedAt + createdAt (cashflow / LoansTx) and shifts schedule due dates.
 */

export type BatchPaymentImportItem = {
  nik: string;
  loan_id?: string | null;
  jumlah: number;
  metode: string;
  tanggal?: string | null;
};

export type BatchPaymentImportResult = {
  processedCount: number;
  failedCount: number;
  errors: Array<{ index: number; identifier: string; message: string }>;
};

export async function batchImportPayments(
  database: Db,
  items: BatchPaymentImportItem[]
): Promise<BatchPaymentImportResult> {
  let processedCount = 0;
  const errors: Array<{ index: number; identifier: string; message: string }> = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const identifier = `NIK ${item.nik}`;

    try {
      let loanId = item.loan_id || null;

      // If no explicit loan_id, look up via NIK
      if (!loanId) {
        const cleanNik = String(item.nik).replace(/\D/g, "");
        const member = await database
          .query("SELECT id FROM members WHERE nik = ? AND deletedAt IS NULL LIMIT 1")
          .get<{ id: string }>(cleanNik);

        if (!member) {
          errors.push({ index: i, identifier, message: `Anggota dengan NIK ${item.nik} tidak ditemukan` });
          continue;
        }

        // Find active loans
        const activeLoans = await database
          .query(`SELECT id FROM loans WHERE memberId = ? AND status = 'Disetujui' AND deletedAt IS NULL ORDER BY createdAt ASC`)
          .all<{ id: string }>(member.id);

        if (activeLoans.length === 0) {
          errors.push({ index: i, identifier, message: `Tidak ada pinjaman aktif untuk NIK ${item.nik}` });
          continue;
        }

        if (activeLoans.length > 1) {
          errors.push({
            index: i,
            identifier,
            message: `Anggota NIK ${item.nik} memiliki ${activeLoans.length} pinjaman aktif — gunakan kolom loan_id untuk menentukan pinjaman yang dituju`
          });
          continue;
        }

        loanId = activeLoans[0].id;
      }

      await recordLoanPayment(database, loanId, {
        amount: item.jumlah,
        method: item.metode,
        paymentDate: item.tanggal ?? undefined,
      });

      processedCount++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Gagal memproses angsuran";
      errors.push({ index: i, identifier, message: msg });
    }
  }

  return { processedCount, failedCount: errors.length, errors };
}

export async function getLoanPayrollDeductions(
  database: Db,
  startDate: string,
  endDate: string
): Promise<any[]> {
  return database
    .query(
      `SELECT 
        COALESCE(e.nip, '') as "employeeId",
        COALESCE(m.name, l.name) as "name",
        COALESCE(m.id, l.memberid) as "memberId",
        COUNT(ls.id) as "loanCount",
        SUM(COALESCE(ls.principalamount, 0) + COALESCE(ls.interestamount, 0)) as "amount",
        SUM(COALESCE(ls.principalamount, 0)) as "principalAmount",
        SUM(COALESCE(ls.interestamount, 0)) as "interestAmount"
      FROM loan_schedules ls
      JOIN loans l ON l.id = ls.loanid
      LEFT JOIN members m ON m.id = l.memberid
      LEFT JOIN employees e ON (e.member_id = m.id OR (m.nik IS NOT NULL AND e.nik = m.nik) OR e.name ILIKE l.name)
      WHERE ls.duedate >= ? AND ls.duedate <= ?
        AND (l.deletedat IS NULL)
        AND NOT (
          l.earlysettledat IS NOT NULL
          AND ls.status = 'Paid'
          AND ls.paidat IS NOT NULL
          AND ls.paidat = l.earlysettledat
        )
      GROUP BY COALESCE(e.nip, ''), COALESCE(m.name, l.name), COALESCE(m.id, l.memberid)
      ORDER BY COALESCE(m.name, l.name) ASC`
    )
    .all(startDate, endDate);
}

export async function getLoanPaymentsLedger(
  database: Db,
  limit: number,
  offset: number
): Promise<{ rows: LoanPaymentRow[]; total: number }> {
  const rows = await database
    .query(`
      SELECT * FROM (
        SELECT
          'pencairan' as "type",
          l.id || '-disburse' as "id",
          l.id as "loanId",
          l.amount as "amount",
          COALESCE(l.approvedAt::text, l.createdAt::text) as "paymentDate",
          'Transfer' as "method",
          COALESCE(m.name, l.name) as "borrowerName"
        FROM loans l
        LEFT JOIN members m ON m.id = l.memberId
        WHERE l.status IN ('Disetujui', 'Lunas', 'Macet')
          AND l.deletedAt IS NULL

        UNION ALL

        SELECT
          'angsuran' as "type",
          p.id as "id",
          p.loanId as "loanId",
          p.amount as "amount",
          p.paymentDate as "paymentDate",
          p.method as "method",
          COALESCE(m.name, l.name) as "borrowerName"
        FROM loan_payments p
        INNER JOIN loans l ON p.loanId = l.id AND l.deletedAt IS NULL
        LEFT JOIN members m ON m.id = l.memberId
      ) combined
      ORDER BY "paymentDate" DESC
      LIMIT ? OFFSET ?
    `)
    .all<LoanPaymentRow>(limit, offset);

  const totalRes = (await database
    .query(`
      SELECT (
        (SELECT COUNT(*) FROM loans WHERE status IN ('Disetujui', 'Lunas', 'Macet') AND deletedAt IS NULL) +
        (SELECT COUNT(*) FROM loan_payments p
         INNER JOIN loans l ON p.loanId = l.id AND l.deletedAt IS NULL)
      ) as count
    `)
    .get<{ count: number }>()) as { count: number } | null;

  return {
    rows,
    total: totalRes?.count ?? 0,
  };
}

export async function getLoanPaymentsByLoanId(
  database: Db,
  loanId: string
): Promise<LoanPaymentRow[]> {
  return database
    .query("SELECT * FROM loan_payments WHERE loanId = ? ORDER BY paymentDate DESC")
    .all<LoanPaymentRow>(loanId);
}

export interface SettleLoanPayrollResult {
  periodMonth: string;
  settledSchedulesCount: number;
  settledBorrowersCount: number;
  totalPrincipal: number;
  totalInterest: number;
  totalLateFee: number;
  totalSettledAmount: number;
  journalEntryId: string | null;
}

export async function getLoanPayrollRecap(
  database: Db,
  startDate: string,
  endDate: string
): Promise<{
  totalSchedules: number;
  paidCount: number;
  unpaidCount: number;
  isSettled: boolean;
  settledAt: string | null;
  totalPrincipal: number;
  totalInterest: number;
  totalAmount: number;
}> {
  const recap = await database.query(`
    SELECT 
      COUNT(ls.id) as total_schedules,
      SUM(CASE WHEN ls.status = 'Paid' THEN 1 ELSE 0 END) as paid_count,
      SUM(CASE WHEN ls.status != 'Paid' THEN 1 ELSE 0 END) as unpaid_count,
      MAX(ls.paidat) as settled_at,
      SUM(COALESCE(ls.principalamount, 0)) as total_principal,
      SUM(COALESCE(ls.interestamount, 0)) as total_interest,
      SUM(COALESCE(ls.principalamount, 0) + COALESCE(ls.interestamount, 0)) as total_amount
    FROM loan_schedules ls
    JOIN loans l ON l.id = ls.loanid
    WHERE ls.duedate >= ? AND ls.duedate <= ?
      AND l.deletedat IS NULL
      AND NOT (
        l.earlysettledat IS NOT NULL
        AND ls.status = 'Paid'
        AND ls.paidat IS NOT NULL
        AND ls.paidat = l.earlysettledat
      )
  `).get<{
    total_schedules: number;
    paid_count: number;
    unpaid_count: number;
    settled_at: string | null;
    total_principal: number;
    total_interest: number;
    total_amount: number;
  }>(startDate, endDate);

  const totalSchedules = Number(recap?.total_schedules || 0);
  const paidCount = Number(recap?.paid_count || 0);
  const unpaidCount = Number(recap?.unpaid_count || 0);
  const isSettled = totalSchedules > 0 && unpaidCount === 0;

  return {
    totalSchedules,
    paidCount,
    unpaidCount,
    isSettled,
    settledAt: recap?.settled_at ? String(recap.settled_at) : null,
    totalPrincipal: Math.round(Number(recap?.total_principal || 0)),
    totalInterest: Math.round(Number(recap?.total_interest || 0)),
    totalAmount: Math.round(Number(recap?.total_amount || 0)),
  };
}

export async function settleLoanPayroll(
  database: Db,
  input: {
    periodMonth: string;
    targetAccountId?: string;
    transactionDate?: string;
  },
  _adminId?: string
): Promise<SettleLoanPayrollResult> {
  const { periodMonth, targetAccountId } = input;
  if (!periodMonth || !/^\d{4}-\d{2}$/.test(periodMonth)) {
    throw new ServiceError("Format periodMonth tidak valid. Gunakan format YYYY-MM", 400);
  }

  const [yearStr, monthStr] = periodMonth.split('-');
  const year = parseInt(yearStr, 10);
  const m = parseInt(monthStr, 10);
  const lastDay = new Date(year, m, 0).getDate();
  const startDate = `${periodMonth}-01`;
  const endDate = `${periodMonth}-${String(lastDay).padStart(2, '0')}`;
  const effectiveDate = input.transactionDate || endDate;

  return await database.transaction(async () => {
    // 0. Klaim slot settlement secara atomik (UNIQUE(settlement_type, period_month))
    // Mencegah race condition dua request payroll paralel untuk periode yang sama.
    const settlementClaim = await claimPayrollSettlement(database, {
      settlementType: "loan_installment",
      periodMonth,
      transactionDate: effectiveDate,
      createdBy: _adminId || "System",
      duplicateErrorMessage: `Seluruh jadwal angsuran pinjaman untuk periode ${periodMonth} sudah lunas dibukukan.`,
    });

    // 1. Ambil & kunci seluruh jadwal angsuran + pinjaman yang belum Paid pada periode ini
    const pendingSchedules = await database.query(`
      SELECT 
        ls.id as schedule_id,
        ls.loanid as loan_id,
        ls.installmentno as installment_no,
        ls.duedate as due_date,
        COALESCE(ls.principalamount, 0) as principal_amount,
        COALESCE(ls.interestamount, 0) as interest_amount,
        COALESCE(ls.latefee, 0) as late_fee,
        COALESCE(ls.paidamount, 0) as paid_amount,
        l.memberid as member_id,
        COALESCE(m.name, l.name) as borrower_name
      FROM loan_schedules ls
      JOIN loans l ON l.id = ls.loanid
      LEFT JOIN members m ON m.id = l.memberid
      WHERE ls.duedate >= ? AND ls.duedate <= ?
        AND ls.status != 'Paid'
        AND l.deletedat IS NULL
      ORDER BY ls.duedate ASC, ls.installmentno ASC
      FOR UPDATE OF ls, l
    `).all<{
      schedule_id: string;
      loan_id: string;
      installment_no: number;
      due_date: string;
      principal_amount: number;
      interest_amount: number;
      late_fee: number;
      paid_amount: number;
      member_id: string;
      borrower_name: string;
    }>(startDate, endDate);

    // 2. Validasi idempotensi
    if (pendingSchedules.length === 0) {
      const existingInPeriod = await database.query(`
        SELECT COUNT(*) as count 
        FROM loan_schedules ls
        JOIN loans l ON l.id = ls.loanid
        WHERE ls.duedate >= ? AND ls.duedate <= ?
          AND l.deletedat IS NULL
      `).get<{ count: number }>(startDate, endDate);

      if (Number(existingInPeriod?.count || 0) > 0) {
        throw new ServiceError(`Seluruh jadwal angsuran pinjaman untuk periode ${periodMonth} sudah lunas dibukukan.`, 400);
      } else {
        throw new ServiceError(`Tidak ada jadwal angsuran pinjaman yang jatuh tempo pada periode ${periodMonth}.`, 400);
      }
    }

    let totalPrincipal = 0;
    let totalInterest = 0;
    let totalLateFee = 0;
    let totalSettledAmount = 0;
    const affectedLoanIds = new Set<string>();
    const uniqueBorrowers = new Set<string>();

    // 3. Catat pembayaran payroll dan lunasi jadwal (hanya memperhitungkan denda yang sudah tercatat sebelumnya,
    //    tidak mengenakan denda baru untuk settlement potong gaji dalam periode yang sama)
    for (const schedule of pendingSchedules) {
      const p = Number(schedule.principal_amount || 0);
      const i = Number(schedule.interest_amount || 0);
      const effectiveLateFee = Math.max(0, Number(schedule.late_fee || 0));
      const installmentTotal = p + i + effectiveLateFee;
      const alreadyPaid = Math.max(0, Number(schedule.paid_amount || 0));
      const {
        remainingLateFee,
        remainingPrincipal,
        remainingInterest,
        remainingTotal: remainingAmount,
      } = calculateScheduleRemainingWithLateFee(p, i, alreadyPaid, effectiveLateFee);

      if (remainingAmount > 0) {
        const paymentId = crypto.randomUUID();
        await database.prepare(`
          INSERT INTO loan_payments (id, loanId, amount, paymentDate, method, paymentType)
          VALUES (?, ?, ?, ?, 'Transfer', 'payroll')
        `).run(paymentId, schedule.loan_id, remainingAmount, effectiveDate);

        totalLateFee += remainingLateFee;
        totalPrincipal += remainingPrincipal;
        totalInterest += remainingInterest;
        totalSettledAmount += remainingAmount;
      }

      await database.prepare(`
        UPDATE loan_schedules
        SET paidamount = ?, latefee = ?, status = 'Paid', paidat = ?, updatedat = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(Math.max(installmentTotal, alreadyPaid), effectiveLateFee, effectiveDate, schedule.schedule_id);

      affectedLoanIds.add(schedule.loan_id);
      uniqueBorrowers.add(schedule.member_id || schedule.borrower_name);
    }

    // 4. Sinkronisasi pinjaman (paidInstallments dan status Lunas)
    for (const loanId of affectedLoanIds) {
      const paidCountRes = await database.query(
        `SELECT COUNT(*) as count FROM loan_schedules WHERE loanid = ? AND status = 'Paid'`
      ).get<{ count: number }>(loanId);
      const paidCount = Number(paidCountRes?.count || 0);

      const totalSchedulesRes = await database.query(
        `SELECT COUNT(*) as count FROM loan_schedules WHERE loanid = ?`
      ).get<{ count: number }>(loanId);
      const totalSchedules = Number(totalSchedulesRes?.count || 0);

      const remainingPendingRes = await database.query(
        `SELECT COUNT(*) as count FROM loan_schedules WHERE loanid = ? AND status IN ('Pending', 'Late')`
      ).get<{ count: number }>(loanId);
      const remainingPending = Number(remainingPendingRes?.count || 0);

      if (totalSchedules > 0 && remainingPending === 0) {
        await database.run(
          `UPDATE loans SET status = 'Lunas', paidinstallments = ? WHERE id = ?`,
          [paidCount, loanId]
        );
      } else {
        await database.run(
          `UPDATE loans SET paidinstallments = ? WHERE id = ?`,
          [paidCount, loanId]
        );
      }
    }

    // 5. Akun kas/bank pelunasan
    let kasCode = '11102'; // default Bank Mandiri
    if (targetAccountId) {
      const acc = await database.query("SELECT code FROM accounts WHERE id = ?").get<{ code: string }>(targetAccountId);
      if (acc?.code) {
        kasCode = acc.code;
      }
    }

    // 6. Buat entri jurnal akuntansi konsolidasi atomik
    let journalEntryId: string | null = null;
    if (totalSettledAmount > 0) {
      const lines: Array<{ account_code: string; debit?: number; credit?: number; description?: string }> = [
        {
          account_code: kasCode,
          debit: totalSettledAmount,
          description: `Penerimaan Pelunasan Payroll Angsuran Pinjaman Periode ${periodMonth}`,
        },
      ];

      if (totalPrincipal > 0) {
        lines.push({
          account_code: '11201',
          credit: totalPrincipal,
          description: `Pelunasan Pokok Pinjaman Payroll Periode ${periodMonth}`,
        });
      }

      if (totalInterest > 0) {
        lines.push({
          account_code: '41101',
          credit: totalInterest,
          description: `Pendapatan Jasa Pinjaman Payroll Periode ${periodMonth}`,
        });
      }

      if (totalLateFee > 0) {
        lines.push({
          account_code: '42102',
          credit: totalLateFee,
          description: `Pendapatan Denda Pinjaman Payroll Periode ${periodMonth}`,
        });
      }

      journalEntryId = await recordAutoJournal({
        transaction_date: effectiveDate,
        description: `Pelunasan Payroll Potong Gaji Pinjaman Periode ${periodMonth} (${uniqueBorrowers.size} Peminjam)`,
        reference_type: 'loan_payroll_settlement',
        reference_id: periodMonth,
        lines,
      });
    }

    // 7. Finalisasi metadata settlement di payroll_settlements
    await finalizePayrollSettlement(database, {
      id: settlementClaim.id,
      totalAmount: totalSettledAmount,
      settledCount: pendingSchedules.length,
      journalEntryId,
    });

    return {
      periodMonth,
      settledSchedulesCount: pendingSchedules.length,
      settledBorrowersCount: uniqueBorrowers.size,
      totalPrincipal,
      totalInterest,
      totalLateFee,
      totalSettledAmount,
      journalEntryId,
    };
  })();
}