import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { signTestToken as sign } from "./helpers/testAuth";
import { app } from "../index";
import { secretKey } from "../middleware";
import db from "../db";
import { applySchemaMigrations } from "../migrations";

describe("Promote Employees to Cooperative Members (#346)", () => {
  let adminToken: string;
  let viewerToken: string;
  const suffix = Date.now().toString().slice(-6);

  let emp1Id = "";
  let emp2Id = "";
  let empPassiveId = "";
  let empInactiveId = "";
  const passiveMemberId = crypto.randomUUID();

  const createdMemberIds: string[] = [passiveMemberId];

  beforeAll(async () => {
    await applySchemaMigrations(db);

    adminToken = await sign(
      {
        sub: `admin-prom-${suffix}`,
        name: "Admin Promote",
        role: "superadmin",
        email: `adm_prom_${suffix}@example.com`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    viewerToken = await sign(
      {
        sub: `viewer-prom-${suffix}`,
        name: "Viewer Promote",
        role: "viewer",
        email: `view_prom_${suffix}@example.com`,
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    // Employee 1: active, no NIK yet
    const r1 = await db
      .query(
        `INSERT INTO employees (employer_id, nip, nik, name, email, phone, base_salary, status, is_member)
         VALUES (1, ?, NULL, ?, ?, '081234567890', 5000000, 'active', false)
         RETURNING id`
      )
      .get<{ id: string | number }>(`NIP1${suffix}`, `Karyawan Satu ${suffix}`, `k1_${suffix}@example.com`);
    emp1Id = String(r1!.id);

    // Employee 2: active, with 16-digit NIK
    const r2 = await db
      .query(
        `INSERT INTO employees (employer_id, nip, nik, name, email, phone, base_salary, status, is_member)
         VALUES (1, ?, ?, ?, ?, '081234567891', 6000000, 'active', false)
         RETURNING id`
      )
      .get<{ id: string | number }>(`NIP2${suffix}`, `3171010101${suffix}`, `Karyawan Dua ${suffix}`, `k2_${suffix}@example.com`);
    emp2Id = String(r2!.id);

    // Passive member + matching active employee
    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, nik, email, simpananPokok, simpananWajib, simpananSukarela, totalSavings)
       VALUES (?, ?, 'Anggota', 'Pasif', '2025-01-01', ?, ?, 100000, 50000, 0, 150000)`,
      [passiveMemberId, `Karyawan Pasif ${suffix}`, `3171020202${suffix}`, `pasif_${suffix}@example.com`]
    );
    const r3 = await db
      .query(
        `INSERT INTO employees (employer_id, nip, nik, name, email, phone, base_salary, status, is_member)
         VALUES (1, ?, ?, ?, ?, '081234567892', 5500000, 'active', false)
         RETURNING id`
      )
      .get<{ id: string | number }>(`NIPP${suffix}`, `3171020202${suffix}`, `Karyawan Pasif ${suffix}`, `pasif_${suffix}@example.com`);
    empPassiveId = String(r3!.id);

    // Inactive employee (resigned)
    const r4 = await db
      .query(
        `INSERT INTO employees (employer_id, nip, nik, name, email, phone, base_salary, status, is_member)
         VALUES (1, ?, ?, ?, ?, '081234567893', 4000000, 'resigned', false)
         RETURNING id`
      )
      .get<{ id: string | number }>(`NIPI${suffix}`, `3171030303${suffix}`, `Karyawan Resign ${suffix}`, `resign_${suffix}@example.com`);
    empInactiveId = String(r4!.id);
  });

  afterAll(async () => {
    try {
      for (const mId of createdMemberIds) {
        await db.run(`DELETE FROM transactions WHERE memberId = ?`, [mId]);
        await db.run(`DELETE FROM members WHERE id = ?`, [mId]);
      }
      await db.run(`DELETE FROM employees WHERE id IN (?, ?, ?, ?)`, [
        emp1Id,
        emp2Id,
        empPassiveId,
        empInactiveId,
      ]);
    } catch {
      // Ignore cleanup errors
    }
  });

  test("viewer without create:members permission receives 403", async () => {
    const res = await app.request("/api/v1/ewa/employees/promote", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${viewerToken}`,
      },
      body: JSON.stringify({
        items: [{ employeeId: emp1Id }],
      }),
    });
    expect(res.status).toBe(403);
  });

  test("single promotion validates NIK format and promotes employee with NIK completion + initial savings", async () => {
    // Invalid NIK (<16 digits) must fail with 400
    const badRes = await app.request("/api/v1/ewa/employees/promote", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        items: [{ employeeId: emp1Id, nik: "12345" }],
      }),
    });
    expect(badRes.status).toBe(400);

    // Valid 16-digit NIK completion + simpanan pokok
    const validNik = `3171090909${suffix}`;
    const okRes = await app.request("/api/v1/ewa/employees/promote", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        items: [{ employeeId: emp1Id, nik: validNik }],
        joinDate: "2026-12-01",
        simpananPokok: 100000,
      }),
    });

    expect(okRes.status).toBe(200);
    const json = (await okRes.json()) as any;
    expect(json.success).toBe(true);
    expect(json.data.promotedCount).toBe(1);
    const newMemberId = json.data.results[0].memberId;
    createdMemberIds.push(newMemberId);

    // Verify employee synced
    const empRow = await db
      .query("SELECT nik, is_member, member_id FROM employees WHERE id = ?")
      .get<any>(emp1Id);
    expect(empRow.nik).toBe(validNik);
    expect(Boolean(empRow.is_member)).toBe(true);
    expect(empRow.member_id).toBe(newMemberId);

    // Verify member row created with portal email and initial savings
    const memRow = await db
      .query("SELECT status, email, simpananPokok FROM members WHERE id = ?")
      .get<any>(newMemberId);
    expect(memRow.status).toBe("Aktif");
    expect(memRow.email).toBe(`k1_${suffix}@example.com`);
    expect(Number(memRow.simpananPokok)).toBe(100000);
  });

  test("bulk promotion reactivates passive member, promotes new member, and isolates inactive failure", async () => {
    const res = await app.request("/api/v1/ewa/employees/promote", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        items: [
          { employeeId: emp2Id },
          { employeeId: empPassiveId },
          { employeeId: empInactiveId },
        ],
        joinDate: "2026-12-01",
      }),
    });

    expect(res.status).toBe(200);
    const json = (await res.json()) as any;
    expect(json.success).toBe(true);
    expect(json.data.promotedCount).toBe(1);
    expect(json.data.reactivatedCount).toBe(1);
    expect(json.data.failedCount).toBe(1);

    const promotedResult = json.data.results.find((r: any) => r.employeeId === emp2Id);
    createdMemberIds.push(promotedResult.memberId);

    // Verify passive member reactivated without 409
    const reactivatedMem = await db
      .query("SELECT status FROM members WHERE id = ?")
      .get<any>(passiveMemberId);
    expect(reactivatedMem.status).toBe("Aktif");

    const reactivatedEmp = await db
      .query("SELECT is_member, member_id FROM employees WHERE id = ?")
      .get<any>(empPassiveId);
    expect(Boolean(reactivatedEmp.is_member)).toBe(true);
    expect(reactivatedEmp.member_id).toBe(passiveMemberId);
  });
});
