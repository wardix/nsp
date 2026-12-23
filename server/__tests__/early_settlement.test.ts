import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { signTestToken as sign } from "./helpers/testAuth";
import { app } from "../index";
import { secretKey } from "../middleware";
import db from "../db";
import {
  createLoan,
  updateLoanStatus,
  updateLoanPayment,
  deleteLoanPayment,
  regenerateLoanInstallmentSchedule,
} from "../services/loanService";
import { applySchemaMigrations } from "../migrations";

describe("Early Loan Settlement Feature (#343)", () => {
  let adminToken: string;
  let memberToken: string;
  let otherMemberToken: string;
  const testSuffix = Date.now().toString().slice(-6);
  const memberId = crypto.randomUUID();
  const otherMemberId = crypto.randomUUID();
  const loanId = crypto.randomUUID();
  const waiveLoanId = crypto.randomUUID();

  beforeAll(async () => {
    await applySchemaMigrations(db);

    adminToken = await sign(
      {
        sub: `admin-settle-${testSuffix}`,
        name: "Admin Settle",
        role: "superadmin",
        email: `adm_settle_${testSuffix}@example.com`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    memberToken = await sign(
      {
        sub: memberId,
        name: `Member Settle ${testSuffix}`,
        role: "member",
        email: `mem_settle_${testSuffix}@example.com`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    otherMemberToken = await sign(
      {
        sub: otherMemberId,
        name: `Other Member ${testSuffix}`,
        role: "member",
        email: `other_settle_${testSuffix}@example.com`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    // Setup member & other member
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2026', 100000, 0, 0, 100000)`,
      [memberId, `Member Settle ${testSuffix}`]
    );

    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2026', 100000, 0, 0, 100000)`,
      [otherMemberId, `Other Member ${testSuffix}`]
    );

    // Create loan: 10,000,000 tenor 6 months at 18% annual interest
    await createLoan(db, {
      id: loanId,
      memberId,
      name: `Member Settle ${testSuffix}`,
      amount: 6_000_000,
      tenor: 6,
      purpose: "Pengembangan Usaha",
      status: "Menunggu",
    });

    // Approve loan to generate schedule
    await updateLoanStatus(db, loanId, "Disetujui", {
      approvedDate: "2026-11-01",
      interestRate: 18,
    });
  });

  afterAll(async () => {
    await db.run("DELETE FROM audit_logs WHERE entity_id IN (?, ?)", [loanId, waiveLoanId]);
    await db.run("DELETE FROM loan_payments WHERE loanId IN (?, ?)", [loanId, waiveLoanId]);
    await db.run("DELETE FROM loan_schedules WHERE loanId IN (?, ?)", [loanId, waiveLoanId]);
    await db.run("DELETE FROM loans WHERE id IN (?, ?)", [loanId, waiveLoanId]);
    await db.run("DELETE FROM members WHERE id IN (?, ?)", [memberId, otherMemberId]);
  });

  test("GET /api/v1/loans/:id/early-settlement-quote returns accurate quote with waived future interest", async () => {
    const res = await app.request(`/api/v1/loans/${loanId}/early-settlement-quote?date=2026-11-05`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${adminToken}`,
      },
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.success).toBe(true);
    expect(json.data).toBeDefined();

    const quote = json.data;
    expect(quote.remainingPrincipal).toBe(6_000_000);
    // Period 1 is active (dueDate ~2026-12-01 >= 2026-11-05), so its interest is payable
    expect(quote.payableInterest).toBeGreaterThan(0);
    // Periods 2-6 interests are waived
    expect(quote.waivedInterestAmount).toBeGreaterThan(0);
    expect(quote.totalPayoffAmount).toBe(quote.remainingPrincipal + quote.payableInterest);
    expect(quote.futureInstallmentsCount).toBe(5);
  });

  test("GET /api/v1/portal/loans/:loanId/early-settlement-quote returns quote for owning member and 404 for other", async () => {
    // Owning member succeeds
    const resOwning = await app.request(`/api/v1/portal/loans/${loanId}/early-settlement-quote`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${memberToken}`,
      },
    });
    expect(resOwning.status).toBe(200);
    const jsonOwning = (await resOwning.json()) as any;
    expect(jsonOwning.success).toBe(true);
    expect(jsonOwning.data.remainingPrincipal).toBe(6_000_000);

    // Non-owning member receives 404
    const resOther = await app.request(`/api/v1/portal/loans/${loanId}/early-settlement-quote`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${otherMemberToken}`,
      },
    });
    expect(resOther.status).toBe(404);
  });

  test("POST /api/v1/loans/:id/early-settlement executes payoff, updates loan & schedules, and balances auto journal", async () => {
    const res = await app.request(`/api/v1/loans/${loanId}/early-settlement`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        paymentDate: "2026-11-05",
        method: "Transfer",
      }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.success).toBe(true);
    expect(json.data.paymentId).toBeDefined();
    expect(json.data.waivedInterestAmount).toBeGreaterThan(0);

    // Verify loan is Lunas and snapshot early settlement columns
    const updatedLoan = await db
      .query("SELECT status, earlySettledAt, waivedInterestAmount, earlySettlementPenalty FROM loans WHERE id = ?")
      .get<any>(loanId);

    expect(updatedLoan.status).toBe("Lunas");
    expect(new Date(updatedLoan.earlySettledAt).toISOString().slice(0, 10)).toBe("2026-11-05");
    expect(updatedLoan.waivedInterestAmount).toBe(json.data.waivedInterestAmount);

    // Verify all schedules are Paid
    const unpaidCount = await db
      .query("SELECT COUNT(*) as count FROM loan_schedules WHERE loanId = ? AND status != 'Paid'")
      .get<any>(loanId);
    expect(Number(unpaidCount.count)).toBe(0);

    // Verify payment recorded with paymentType = early_settlement
    const payment = await db
      .query("SELECT amount, paymentType FROM loan_payments WHERE id = ?")
      .get<any>(json.data.paymentId);
    expect(payment.paymentType).toBe("early_settlement");
    expect(Number(payment.amount)).toBe(json.data.payoffAmount);

    // Verify auto journal entries balance
    const journal = await db
      .query("SELECT id FROM journal_entries WHERE reference_id = ? AND reference_type = 'loan_payment'")
      .get<any>(json.data.paymentId);
    expect(journal).toBeDefined();

    const lines = await db
      .query("SELECT SUM(debit) as total_debit, SUM(credit) as total_credit FROM journal_lines WHERE journal_entry_id = ?")
      .get<any>(journal.id);
    expect(Number(lines.total_debit)).toBe(Number(lines.total_credit));
    expect(Number(lines.total_debit)).toBe(json.data.payoffAmount);
  });

  test("guards prevent mutating payments or regenerating schedules on early settled loan", async () => {
    // Attempt to update payment
    expect(async () => {
      await updateLoanPayment(db, loanId, "fake-payment-id", { amount: 500_000 });
    }).toThrow("Pembayaran tidak dapat diubah karena pinjaman telah dilunasi dipercepat");

    // Attempt to delete payment
    expect(async () => {
      await deleteLoanPayment(db, loanId, "fake-payment-id");
    }).toThrow("Pembayaran tidak dapat dihapus karena pinjaman telah dilunasi dipercepat");

    // Attempt to regenerate schedules
    expect(async () => {
      await regenerateLoanInstallmentSchedule(db, loanId);
    }).toThrow("Jadwal angsuran tidak dapat diubah karena pinjaman telah dilunasi dipercepat");
  });

  test("admin can waive current period interest via quote and early-settlement with audit log (Issue #371)", async () => {
    await createLoan(db, {
      id: waiveLoanId,
      memberId,
      name: `Member Settle ${testSuffix}`,
      amount: 6_000_000,
      tenor: 6,
      purpose: "Pelunasan Toleransi Awal Bulan",
      status: "Menunggu",
    });

    await updateLoanStatus(db, waiveLoanId, "Disetujui", {
      approvedDate: "2026-10-31",
      interestRate: 18,
      firstInstallmentDate: "2026-11-30",
    });

    // Mark period 1 (2026-11-30) as Paid; member settles on 2026-12-01 (1 day past month end)
    await db.run(
      `UPDATE loan_schedules
       SET paidAmount = principalAmount + interestAmount, status = 'Paid', paidAt = '2026-11-30'
       WHERE loanId = ? AND installmentNo = 1`,
      [waiveLoanId]
    );

    const stdQuoteRes = await app.request(
      `/api/v1/loans/${waiveLoanId}/early-settlement-quote?date=2026-12-01`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(stdQuoteRes.status).toBe(200);
    const stdQuote = ((await stdQuoteRes.json()) as any).data;
    expect(stdQuote.payableInterest).toBeGreaterThan(0);

    const waiveQuoteRes = await app.request(
      `/api/v1/loans/${waiveLoanId}/early-settlement-quote?date=2026-12-01&waiveCurrentInterest=true`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    expect(waiveQuoteRes.status).toBe(200);
    const waiveQuote = ((await waiveQuoteRes.json()) as any).data;
    expect(waiveQuote.payableInterest).toBe(0);
    expect(waiveQuote.waivedInterestAmount).toBe(
      stdQuote.waivedInterestAmount + stdQuote.payableInterest
    );
    expect(waiveQuote.totalPayoffAmount).toBe(waiveQuote.remainingPrincipal);

    const bankAccount = await db
      .query("SELECT id FROM accounts WHERE code = '11102' LIMIT 1")
      .get<{ id: string }>();
    expect(bankAccount?.id).toBeDefined();

    const settleRes = await app.request(`/api/v1/loans/${waiveLoanId}/early-settlement`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        paymentDate: "2026-12-01",
        method: "Transfer Bank",
        paymentSourceAccountId: bankAccount!.id,
        waiveCurrentInterest: true,
        notes: "Toleransi telat 1 hari awal bulan",
      }),
    });
    expect(settleRes.status).toBe(200);
    const settleJson = (await settleRes.json()) as any;
    expect(settleJson.data.payoffAmount).toBe(waiveQuote.remainingPrincipal);
    expect(settleJson.data.waivedInterestAmount).toBe(waiveQuote.waivedInterestAmount);

    // Verify loan_schedules period 2..6 all have interestAmount = 0 and status = Paid
    const remainingUnpaidInterest = await db
      .query("SELECT COALESCE(SUM(interestAmount), 0) as total FROM loan_schedules WHERE loanId = ? AND installmentNo >= 2")
      .get<{ total: number | string }>(waiveLoanId);
    expect(Number(remainingUnpaidInterest?.total || 0)).toBe(0);

    // Verify auto journal balances at 2026-12-01
    const journal = await db
      .query("SELECT id, transaction_date::text as transaction_date FROM journal_entries WHERE reference_id = ? AND reference_type = 'loan_payment'")
      .get<any>(settleJson.data.paymentId);
    expect(journal).toBeDefined();
    expect(String(journal.transaction_date).slice(0, 10)).toBe("2026-12-01");

    const lines = await db
      .query("SELECT SUM(debit) as total_debit, SUM(credit) as total_credit FROM journal_lines WHERE journal_entry_id = ?")
      .get<any>(journal.id);
    expect(Number(lines.total_debit)).toBe(Number(lines.total_credit));
    expect(Number(lines.total_debit)).toBe(waiveQuote.remainingPrincipal);

    const debitLine = await db
      .query("SELECT account_id, debit FROM journal_lines WHERE journal_entry_id = ? AND debit > 0")
      .get<{ account_id: string; debit: number }>(journal.id);
    expect(debitLine?.account_id).toBe(bankAccount!.id);

    // Verify audit log records waiveCurrentInterest
    const auditLog = await db
      .query("SELECT after FROM audit_logs WHERE action = 'early_settle_loan' AND entity_id = ? ORDER BY created_at DESC LIMIT 1")
      .get<{ after: string | Record<string, unknown> }>(waiveLoanId);
    expect(auditLog).toBeDefined();
    const afterObj = typeof auditLog!.after === "string" ? JSON.parse(auditLog!.after) : auditLog!.after;
    expect(afterObj.waiveCurrentInterest).toBe(true);
    expect(afterObj.notes).toBe("Toleransi telat 1 hari awal bulan");
  });
});
