import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { signTestToken as sign } from "./helpers/testAuth";
import { app } from "../index";
import { secretKey } from "../middleware";
import db from "../db";
import { createLoan, updateLoanStatus } from "../services/loanService";
import { applySchemaMigrations } from "../migrations";

describe("Self-Service Early Settlement Requests (#345)", () => {
  let adminToken: string;
  let memberToken: string;
  let otherMemberToken: string;
  const testSuffix = Date.now().toString().slice(-6);
  const memberId = crypto.randomUUID();
  const otherMemberId = crypto.randomUUID();
  let loanId = "";
  let waiveReqLoanId = "";
  let firstRequestId = "";
  let secondRequestId = "";

  beforeAll(async () => {
    await applySchemaMigrations(db);

    adminToken = await sign(
      {
        sub: `admin-esr-${testSuffix}`,
        name: "Admin ESR",
        role: "superadmin",
        email: `adm_esr_${testSuffix}@example.com`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    memberToken = await sign(
      {
        sub: memberId,
        name: `Member ESR ${testSuffix}`,
        role: "member",
        email: `mem_esr_${testSuffix}@example.com`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    otherMemberToken = await sign(
      {
        sub: otherMemberId,
        name: `Other Member ESR ${testSuffix}`,
        role: "member",
        email: `other_esr_${testSuffix}@example.com`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2026', 100000, 0, 0, 100000)`,
      [memberId, `Member ESR ${testSuffix}`]
    );

    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '01 Jan 2026', 100000, 0, 0, 100000)`,
      [otherMemberId, `Other Member ESR ${testSuffix}`]
    );

    const created = await createLoan(db, {
      memberId,
      name: `Member ESR ${testSuffix}`,
      amount: 6_000_000,
      tenor: 6,
      purpose: "Modal Kerja ESR",
      status: "Menunggu",
    });
    loanId = created.id;

    await updateLoanStatus(db, loanId, "Disetujui", {
      approvedDate: "2026-10-01",
      interestRate: 12,
      firstInstallmentDate: "2026-11-10",
    });
  });

  afterAll(async () => {
    try {
      await db.run(`DELETE FROM audit_logs WHERE entity_id IN (?, ?)`, [loanId, waiveReqLoanId]);
      await db.run(`DELETE FROM loan_early_settlement_requests WHERE member_id IN (?, ?)`, [
        memberId,
        otherMemberId,
      ]);
      await db.run(`DELETE FROM loan_payments WHERE loanId IN (?, ?)`, [loanId, waiveReqLoanId]);
      await db.run(`DELETE FROM loan_schedules WHERE loanId IN (?, ?)`, [loanId, waiveReqLoanId]);
      await db.run(`DELETE FROM loans WHERE id IN (?, ?)`, [loanId, waiveReqLoanId]);
      await db.run(`DELETE FROM members WHERE id IN (?, ?)`, [memberId, otherMemberId]);
    } catch {
      // Ignore cleanup errors
    }
  });

  test("member can submit early settlement request and anti-duplication prevents second pending request", async () => {
    const res = await app.request(`/api/v1/portal/loans/${loanId}/early-settlement-request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${memberToken}`,
      },
      body: JSON.stringify({
        transferDate: "2026-11-05",
        senderBank: "BCA",
        senderAccount: "1234567890",
        senderName: `Member ESR ${testSuffix}`,
        proofUrl: `/uploads/savings/1700000000000_${memberId}_a1b2c3d4_proof-esr.png`,
        proofName: "proof-esr.png",
        notes: "Pelunasan lebih awal",
      }),
    });

    expect(res.status).toBe(201);
    const json = (await res.json()) as any;
    expect(json.success).toBe(true);
    expect(json.data.status).toBe("Menunggu");
    expect(json.data.quotedAmount).toBeGreaterThan(0);
    expect(json.data.waivedInterestAmount).toBeGreaterThan(0);
    firstRequestId = json.data.id;

    // Duplicate submission while pending must fail with 400
    const dupRes = await app.request(`/api/v1/portal/loans/${loanId}/early-settlement-request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${memberToken}`,
      },
      body: JSON.stringify({
        transferDate: "2026-11-05",
      }),
    });
    expect(dupRes.status).toBe(400);
  });

  test("cross-member protection blocks other member from submitting request for loan", async () => {
    const res = await app.request(`/api/v1/portal/loans/${loanId}/early-settlement-request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${otherMemberToken}`,
      },
      body: JSON.stringify({
        transferDate: "2026-11-05",
      }),
    });

    expect(res.status).toBe(404);
  });

  test("member can list own requests and admin can list & reject a request", async () => {
    const memberListRes = await app.request(
      `/api/v1/portal/loans/early-settlement-requests?loanId=${loanId}`,
      {
        headers: { Authorization: `Bearer ${memberToken}` },
      }
    );
    expect(memberListRes.status).toBe(200);
    const memberListJson = (await memberListRes.json()) as any;
    expect(memberListJson.data.length).toBe(1);
    expect(memberListJson.data[0].id).toBe(firstRequestId);

    const adminListRes = await app.request(
      `/api/v1/loans/early-settlement-requests?status=Menunggu`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    expect(adminListRes.status).toBe(200);
    const adminListJson = (await adminListRes.json()) as any;
    expect(adminListJson.data.data.some((r: any) => r.id === firstRequestId)).toBe(true);

    // Reject first request
    const rejectRes = await app.request(
      `/api/v1/loans/early-settlement-requests/${firstRequestId}/reject`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          rejectionReason: "Bukti transfer buram",
        }),
      }
    );
    expect(rejectRes.status).toBe(200);
    const rejectJson = (await rejectRes.json()) as any;
    expect(rejectJson.data.status).toBe("Ditolak");
    expect(rejectJson.data.rejectionReason).toBe("Bukti transfer buram");
  });

  test("after rejection, member can re-submit and admin approval atomically settles loan", async () => {
    const resubmitRes = await app.request(`/api/v1/portal/loans/${loanId}/early-settlement-request`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${memberToken}`,
      },
      body: JSON.stringify({
        transferDate: "2026-11-05",
        proofUrl: `/uploads/savings/1700000000000_${memberId}_b2c3d4e5_proof-esr-2.png`,
        proofName: "proof-esr-2.png",
      }),
    });
    expect(resubmitRes.status).toBe(201);
    const resubmitJson = (await resubmitRes.json()) as any;
    secondRequestId = resubmitJson.data.id;

    // Admin approves
    const approveRes = await app.request(
      `/api/v1/loans/early-settlement-requests/${secondRequestId}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          paymentDate: "2026-11-05",
        }),
      }
    );
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as any;
    expect(approveJson.success).toBe(true);
    expect(approveJson.data.request.status).toBe("Disetujui");
    expect(approveJson.data.request.paymentId).toBeDefined();

    // Verify loan is now Lunas & earlySettledAt is set
    const updatedLoan = await db
      .query("SELECT status, earlySettledAt, waivedInterestAmount FROM loans WHERE id = ?")
      .get<any>(loanId);
    expect(updatedLoan.status).toBe("Lunas");
    expect(updatedLoan.earlySettledAt).toBeTruthy();
    expect(updatedLoan.waivedInterestAmount).toBeGreaterThan(0);

    // Double approval must fail
    const doubleApproveRes = await app.request(
      `/api/v1/loans/early-settlement-requests/${secondRequestId}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({}),
      }
    );
    expect(doubleApproveRes.status).toBe(400);
  });

  test("admin can approve member request with waiveCurrentInterest=true and record audit log (Issue #371)", async () => {
    const created = await createLoan(db, {
      memberId,
      name: `Member ESR ${testSuffix}`,
      amount: 6_000_000,
      tenor: 6,
      purpose: "Modal Kerja Toleransi",
      status: "Menunggu",
    });
    waiveReqLoanId = created.id;

    await updateLoanStatus(db, waiveReqLoanId, "Disetujui", {
      approvedDate: "2026-10-31",
      interestRate: 12,
      firstInstallmentDate: "2026-11-30",
    });

    await db.run(
      `UPDATE loan_schedules
       SET paidAmount = principalAmount + interestAmount, status = 'Paid', paidAt = '2026-11-30'
       WHERE loanId = ? AND installmentNo = 1`,
      [waiveReqLoanId]
    );

    const submitRes = await app.request(
      `/api/v1/portal/loans/${waiveReqLoanId}/early-settlement-request`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${memberToken}`,
        },
        body: JSON.stringify({
          transferDate: "2026-12-01",
        }),
      }
    );
    expect(submitRes.status).toBe(201);
    const submitted = ((await submitRes.json()) as any).data;
    expect(submitted.payableInterest).toBeGreaterThan(0);

    const approveRes = await app.request(
      `/api/v1/loans/early-settlement-requests/${submitted.id}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          paymentDate: "2026-12-01",
          waiveCurrentInterest: true,
          notes: "Disetujui pengurus bebas bunga berjalan",
        }),
      }
    );
    expect(approveRes.status).toBe(200);
    const approveJson = (await approveRes.json()) as any;
    expect(approveJson.data.settlement.payoffAmount).toBe(submitted.remainingPrincipal);
    expect(approveJson.data.settlement.waivedInterestAmount).toBe(
      submitted.waivedInterestAmount + submitted.payableInterest
    );

    const auditLog = await db
      .query(
        "SELECT after FROM audit_logs WHERE action = 'approve_early_settlement_request' AND entity_id = ? ORDER BY created_at DESC LIMIT 1"
      )
      .get<{ after: string | Record<string, unknown> }>(submitted.id);
    expect(auditLog).toBeDefined();
    const afterObj = typeof auditLog!.after === "string" ? JSON.parse(auditLog!.after) : auditLog!.after;
    expect(afterObj.waiveCurrentInterest).toBe(true);
    expect(afterObj.notes).toBe("Disetujui pengurus bebas bunga berjalan");
  });
});
