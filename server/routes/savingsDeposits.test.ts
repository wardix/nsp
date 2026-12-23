import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { signTestToken as sign } from "../__tests__/helpers/testAuth";
import server from "../index";
import { secretKey } from "../middleware";
import db from "../db";

describe("Savings Deposits Member Edit/Cancel & Admin Override API (#391)", () => {
  const suffix = Date.now().toString().slice(-6);
  const member1Id = `m-sd1-${suffix}`;
  const member2Id = `m-sd2-${suffix}`;
  const adminId = `adm-sd-${suffix}`;

  let member1Token: string;
  let member2Token: string;
  let adminToken: string;

  beforeAll(async () => {
    await db.run(
      `INSERT INTO admins (id, email, password, role, name) VALUES (?, ?, 'secret', 'superadmin', ?)`,
      [adminId, `adm_sd_${suffix}@example.com`, `Admin SD ${suffix}`]
    );
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '2026-01-01', 500000, 0, 0, 500000)`,
      [member1Id, `Member SD 1 ${suffix}`]
    );
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Aktif', '2026-01-01', 500000, 0, 0, 500000)`,
      [member2Id, `Member SD 2 ${suffix}`]
    );

    const exp = Math.floor(Date.now() / 1000) + 3600;
    member1Token = await sign({ sub: member1Id, role: "member", memberId: member1Id, exp }, secretKey);
    member2Token = await sign({ sub: member2Id, role: "member", memberId: member2Id, exp }, secretKey);
    adminToken = await sign(
      { sub: adminId, name: `Admin SD ${suffix}`, role: "superadmin", email: `adm_sd_${suffix}@example.com`, exp },
      secretKey
    );
  });

  afterAll(async () => {
    for (const mid of [member1Id, member2Id]) {
      await db.run("DELETE FROM journal_lines WHERE journal_entry_id IN (SELECT id FROM journal_entries WHERE reference_id IN (SELECT id FROM transactions WHERE memberId = ?))", [mid]);
      await db.run("DELETE FROM journal_entries WHERE reference_id IN (SELECT id FROM transactions WHERE memberId = ?)", [mid]);
      await db.run("DELETE FROM savings_deposits WHERE member_id = ?", [mid]);
      await db.run("DELETE FROM transactions WHERE memberId = ?", [mid]);
      await db.run("DELETE FROM members WHERE id = ?", [mid]);
    }
    await db.run("DELETE FROM audit_logs WHERE actor = ?", [`Admin SD ${suffix}`]);
    await db.run("DELETE FROM admins WHERE id = ?", [adminId]);
  });

  test("member can PATCH and POST cancel pending deposit; non-owner receives 403; verified cannot be edited", async () => {
    const today = new Date().toISOString().slice(0, 10);

    const createRes = await server.fetch(
      new Request("http://localhost/api/v1/portal/savings/deposit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${member1Token}`,
        },
        body: JSON.stringify({
          savingsType: "wajib",
          amount: 100000,
          transferDate: today,
          notes: "Awal wajib",
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { data: { id: string } };
    const depId = created.data.id;

    // Cross-member PATCH -> 403
    const forbiddenPatch = await server.fetch(
      new Request(`http://localhost/api/v1/portal/savings/deposits/${depId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${member2Token}`,
        },
        body: JSON.stringify({ savingsType: "sukarela" }),
      })
    );
    expect(forbiddenPatch.status).toBe(403);

    // Owner PATCH -> 200
    const okPatch = await server.fetch(
      new Request(`http://localhost/api/v1/portal/savings/deposits/${depId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${member1Token}`,
        },
        body: JSON.stringify({ savingsType: "sukarela", notes: "Ubah ke sukarela" }),
      })
    );
    expect(okPatch.status).toBe(200);
    const patchedJson = (await okPatch.json()) as { data: { savingsType: string; notes: string } };
    expect(patchedJson.data.savingsType).toBe("sukarela");
    expect(patchedJson.data.notes).toBe("Ubah ke sukarela");

    // Cross-member cancel -> 403
    const forbiddenCancel = await server.fetch(
      new Request(`http://localhost/api/v1/portal/savings/deposits/${depId}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${member2Token}` },
      })
    );
    expect(forbiddenCancel.status).toBe(403);

    // Owner cancel -> 200
    const okCancel = await server.fetch(
      new Request(`http://localhost/api/v1/portal/savings/deposits/${depId}/cancel`, {
        method: "POST",
        headers: { Authorization: `Bearer ${member1Token}` },
      })
    );
    expect(okCancel.status).toBe(200);
    const canceledJson = (await okCancel.json()) as { data: { status: string } };
    expect(canceledJson.data.status).toBe("Dibatalkan");

    // Cannot PATCH after cancel -> 400
    const patchAfterCancel = await server.fetch(
      new Request(`http://localhost/api/v1/portal/savings/deposits/${depId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${member1Token}`,
        },
        body: JSON.stringify({ savingsType: "wajib" }),
      })
    );
    expect(patchAfterCancel.status).toBe(400);
  });

  test("admin can override savingsType during approve and writes before/after to audit_logs", async () => {
    const today = new Date().toISOString().slice(0, 10);

    const createRes = await server.fetch(
      new Request("http://localhost/api/v1/portal/savings/deposit", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${member1Token}`,
        },
        body: JSON.stringify({
          savingsType: "wajib",
          amount: 200000,
          transferDate: today,
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { data: { id: string } };
    const depId = created.data.id;

    const approveRes = await server.fetch(
      new Request(`http://localhost/api/v1/savings/deposits/${depId}/approve`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ savingsType: "sukarela" }),
      })
    );
    expect(approveRes.status).toBe(200);
    const approvedJson = (await approveRes.json()) as { data: { savingsType: string; status: string } };
    expect(approvedJson.data.status).toBe("Diverifikasi");
    expect(approvedJson.data.savingsType).toBe("sukarela");

    // Check member balance credited to sukarela
    const memberRow = await db
      .query("SELECT simpananWajib, simpananSukarela, totalSavings FROM members WHERE id = ?")
      .get<{ simpananWajib: number; simpananSukarela: number; totalSavings: number }>(member1Id);
    expect(Number(memberRow?.simpananWajib)).toBe(0);
    expect(Number(memberRow?.simpananSukarela)).toBe(200000);
    expect(Number(memberRow?.totalSavings)).toBe(700000);

    // Check audit_logs before/after
    const auditRow = await db
      .query("SELECT before, after FROM audit_logs WHERE entity = 'savings_deposits' AND entity_id = ? ORDER BY created_at DESC LIMIT 1")
      .get<{ before: string | Record<string, unknown> | null; after: string | Record<string, unknown> | null }>(depId);
    expect(auditRow).toBeDefined();
    const beforeObj = typeof auditRow!.before === "string" ? JSON.parse(auditRow!.before) : auditRow!.before;
    const afterObj = typeof auditRow!.after === "string" ? JSON.parse(auditRow!.after) : auditRow!.after;
    expect(beforeObj).toEqual({ savingsType: "wajib" });
    expect(afterObj.savingsType).toBe("sukarela");

    // Member cannot edit after Diverifikasi
    const patchVerified = await server.fetch(
      new Request(`http://localhost/api/v1/portal/savings/deposits/${depId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${member1Token}`,
        },
        body: JSON.stringify({ savingsType: "wajib" }),
      })
    );
    expect(patchVerified.status).toBe(400);
  });
});
