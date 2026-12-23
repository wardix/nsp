import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { signTestToken as sign } from "./helpers/testAuth";
import server from "../index";
import { secretKey } from "../middleware";
import db from "../db";

describe("2-Step Loan Approval & Disbursement Workflow (#393)", () => {
  const suffix = Date.now().toString().slice(-6);
  const memberId = `m-l393-${suffix}`;
  const adminId = `adm-l393-${suffix}`;
  const adminName = `Admin L393 ${suffix}`;
  const createdLoanIds: string[] = [];

  let adminToken: string;

  beforeAll(async () => {
    await db.run(
      `INSERT INTO admins (id, email, password, role, name) VALUES (?, ?, 'secret', 'superadmin', ?)`,
      [adminId, `adm_l393_${suffix}@example.com`, adminName]
    );
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '2026-01-01', 500000, 100000, 0, 600000)`,
      [memberId, `Member L393 ${suffix}`]
    );
    adminToken = await sign(
      { sub: adminId, name: adminName, role: "superadmin", email: `adm_l393_${suffix}@example.com`, exp: Math.floor(Date.now() / 1000) + 3600 },
      secretKey
    );
  });

  afterAll(async () => {
    for (const loanId of createdLoanIds) {
      await db.run("DELETE FROM journal_lines WHERE journal_entry_id IN (SELECT id FROM journal_entries WHERE reference_id = ?)", [loanId]);
      await db.run("DELETE FROM journal_entries WHERE reference_id = ?", [loanId]);
      await db.run("DELETE FROM loan_schedules WHERE loanId = ?", [loanId]);
      await db.run("DELETE FROM loans WHERE id = ?", [loanId]);
    }
    await db.run("DELETE FROM audit_logs WHERE actor = ?", [`adm_l393_${suffix}@example.com`]);
    await db.run("DELETE FROM members WHERE id = ?", [memberId]);
    await db.run("DELETE FROM admins WHERE id = ?", [adminId]);
  });

  test("Menunggu -> Menunggu Pencairan does not create schedules or journal, then Menunggu Pencairan -> Disetujui books both atomically", async () => {
    const createRes = await server.fetch(
      new Request("http://localhost/api/v1/loans", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          memberId,
          name: `Member L393 ${suffix}`,
          amount: 3000000,
          tenor: 6,
          purpose: "Modal Usaha #393",
          status: "Menunggu",
          loanDate: "2026-11-28",
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };
    const loanId = created.id;
    createdLoanIds.push(loanId);

    // Step 1: Pre-approve (Menunggu -> Menunggu Pencairan)
    const preApproveRes = await server.fetch(
      new Request(`http://localhost/api/v1/loans/${loanId}/status`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          status: "Menunggu Pencairan",
          approvalNotes: "Disetujui komite, menunggu tanda tangan perjanjian",
        }),
      })
    );
    expect(preApproveRes.status).toBe(200);

    const loanAfterPre = await db
      .query('SELECT status, approvedat as "approvedAt", pre_approved_at, pre_approved_by, approval_notes, schedulegenerated as "scheduleGenerated" FROM loans WHERE id = ?')
      .get<{
        status: string;
        approvedAt: string | null;
        pre_approved_at: string | null;
        pre_approved_by: string | null;
        approval_notes: string | null;
        scheduleGenerated: boolean;
      }>(loanId);
    expect(loanAfterPre?.status).toBe("Menunggu Pencairan");
    expect(loanAfterPre?.pre_approved_at).toBeTruthy();
    expect(loanAfterPre?.pre_approved_by).toBe(`adm_l393_${suffix}@example.com`);
    expect(loanAfterPre?.approval_notes).toBe("Disetujui komite, menunggu tanda tangan perjanjian");
    expect(loanAfterPre?.approvedAt).toBeNull();
    expect(Boolean(loanAfterPre?.scheduleGenerated)).toBe(false);

    // Verify 0 schedules and 0 disbursement journals exist yet
    const schedCountBefore = await db
      .query("SELECT COUNT(*) as c FROM loan_schedules WHERE loanId = ?")
      .get<{ c: number | string }>(loanId);
    expect(Number(schedCountBefore?.c || 0)).toBe(0);

    const journalCountBefore = await db
      .query("SELECT COUNT(*) as c FROM journal_entries WHERE reference_type = 'loan_disbursement' AND reference_id = ?")
      .get<{ c: number | string }>(loanId);
    expect(Number(journalCountBefore?.c || 0)).toBe(0);

    // Step 2: Disbursement (Menunggu Pencairan -> Disetujui) with real disbursement date
    const disburseRes = await server.fetch(
      new Request(`http://localhost/api/v1/loans/${loanId}/status`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          status: "Disetujui",
          approvedDate: "2026-12-03",
          interestRate: 12,
          firstInstallmentDate: "2026-12-31",
        }),
      })
    );
    expect(disburseRes.status).toBe(200);

    const schedCountAfter = await db
      .query("SELECT COUNT(*) as c FROM loan_schedules WHERE loanId = ?")
      .get<{ c: number | string }>(loanId);
    expect(Number(schedCountAfter?.c || 0)).toBe(6);

    const journalAfter = await db
      .query("SELECT transaction_date::text as transaction_date FROM journal_entries WHERE reference_type = 'loan_disbursement' AND reference_id = ?")
      .get<{ transaction_date: string }>(loanId);
    expect(journalAfter?.transaction_date.slice(0, 10)).toBe("2026-12-03");

    // Verify separate audit_logs entries: pre_approve_loan and approve_loan
    const audits = await db
      .query("SELECT action FROM audit_logs WHERE entity = 'loans' AND entity_id = ? ORDER BY created_at ASC")
      .all<{ action: string }>(loanId);
    const actions = audits.map((a) => a.action);
    expect(actions).toContain("pre_approve_loan");
    expect(actions).toContain("approve_loan");
  });

  test("Menunggu Pencairan can still be rejected/canceled if signing fails", async () => {
    const createRes = await server.fetch(
      new Request("http://localhost/api/v1/loans", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          memberId,
          name: `Member L393 ${suffix}`,
          amount: 1500000,
          tenor: 3,
          purpose: "Test Batal Tanda Tangan #393",
          status: "Menunggu",
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string };
    const loanId = created.id;
    createdLoanIds.push(loanId);

    const preRes = await server.fetch(
      new Request(`http://localhost/api/v1/loans/${loanId}/status`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: "Menunggu Pencairan" }),
      })
    );
    expect(preRes.status).toBe(200);

    const rejectRes = await server.fetch(
      new Request(`http://localhost/api/v1/loans/${loanId}/status`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          status: "Ditolak",
          rejectionReason: "Pemohon membatalkan sebelum tanda tangan",
        }),
      })
    );
    expect(rejectRes.status).toBe(200);

    const loanRow = await db
      .query("SELECT status, rejection_reason FROM loans WHERE id = ?")
      .get<{ status: string; rejection_reason: string | null }>(loanId);
    expect(loanRow?.status).toBe("Ditolak");
    expect(loanRow?.rejection_reason).toBe("Pemohon membatalkan sebelum tanda tangan");
  });
});
