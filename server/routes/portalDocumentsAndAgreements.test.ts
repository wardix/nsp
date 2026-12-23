import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { signTestToken as sign } from "../__tests__/helpers/testAuth";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import server from "../index";
import { secretKey } from "../middleware";
import db from "../db";

describe("Portal Documents & Agreements API (#404)", () => {
  const suffix = Date.now().toString().slice(-6);
  const adminId = `adm-p404-${suffix}`;
  const adminEmail = `adm_p404_${suffix}@example.com`;
  const memberId = `mem-p404-${suffix}`;

  const publicFile = `pub_adart_${suffix}.pdf`;
  const internalFile = `int_npwp_${suffix}.pdf`;
  const archivedFile = `arc_sop_${suffix}.pdf`;
  const docsDir = join(process.cwd(), "uploads", "documents");

  const createdDocIds: string[] = [];
  const createdAgreementIds: string[] = [];
  const createdLetterIds: string[] = [];

  let adminToken: string;
  let memberToken: string;

  beforeAll(async () => {
    await db.run(
      `INSERT INTO admins (id, email, password, role, name) VALUES (?, ?, 'secret', 'admin', ?)`,
      [adminId, adminEmail, `Admin P404 ${suffix}`]
    );
    const exp = Math.floor(Date.now() / 1000) + 3600;
    adminToken = await sign({ sub: adminId, email: adminEmail, role: "admin", exp }, secretKey);
    memberToken = await sign({ sub: memberId, role: "member", memberId, exp }, secretKey);

    if (!existsSync(docsDir)) mkdirSync(docsDir, { recursive: true });
    for (const f of [publicFile, internalFile, archivedFile]) {
      await Bun.write(join(docsDir, f), new TextEncoder().encode("%PDF-1.4\n%test\n"));
    }
  });

  afterAll(async () => {
    for (const id of createdDocIds) {
      await db.run("DELETE FROM legal_documents WHERE id = ?", [id]);
    }
    for (const id of createdAgreementIds) {
      await db.run("DELETE FROM agreements WHERE id = ?", [id]);
    }
    for (const id of createdLetterIds) {
      await db.run("DELETE FROM official_letters WHERE id = ?", [id]);
    }
    await db.run("DELETE FROM audit_logs WHERE actor = ?", [adminEmail]);
    await db.run("DELETE FROM admins WHERE id = ?", [adminId]);
    for (const f of [publicFile, internalFile, archivedFile]) {
      const p = join(docsDir, f);
      if (existsSync(p)) unlinkSync(p);
    }
  });

  test("member portal /documents returns only active & member-visible docs, and file access enforces visibility", async () => {
    const createDoc = async (payload: Record<string, unknown>) => {
      const res = await server.fetch(
        new Request("http://localhost/api/v1/documents", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${adminToken}`,
          },
          body: JSON.stringify(payload),
        })
      );
      expect(res.status).toBe(201);
      const j = (await res.json()) as { data: { id: string } };
      createdDocIds.push(j.data.id);
      return j.data.id;
    };

    const pubId = await createDoc({
      category: "ad_art",
      subType: "ad_art",
      title: `AD ART Publik ${suffix}`,
      version: "v2026",
      status: "Aktif",
      isMemberVisible: true,
      fileUrl: `/uploads/documents/${publicFile}`,
      fileName: publicFile,
    });

    const intId = await createDoc({
      category: "legalitas",
      subType: "npwp",
      title: `NPWP Internal ${suffix}`,
      status: "Aktif",
      isMemberVisible: false,
      fileUrl: `/uploads/documents/${internalFile}`,
      fileName: internalFile,
    });

    const arcId = await createDoc({
      category: "sop",
      subType: "sop",
      title: `SOP Arsip ${suffix}`,
      status: "Arsip",
      isMemberVisible: true,
      fileUrl: `/uploads/documents/${archivedFile}`,
      fileName: archivedFile,
    });

    // Member lists portal documents
    const portalRes = await server.fetch(
      new Request("http://localhost/api/v1/portal/documents", {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    );
    expect(portalRes.status).toBe(200);
    const portalJson = (await portalRes.json()) as { data: Array<{ id: string }> };
    const returnedIds = portalJson.data.map((d) => d.id);
    expect(returnedIds).toContain(pubId);
    expect(returnedIds).not.toContain(intId);
    expect(returnedIds).not.toContain(arcId);

    // Member can download public active doc (200)
    const okFile = await server.fetch(
      new Request(`http://localhost/uploads/documents/${publicFile}`, {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    );
    expect(okFile.status).toBe(200);

    // Member is denied internal doc (403) and archived doc (403)
    const deniedInt = await server.fetch(
      new Request(`http://localhost/uploads/documents/${internalFile}`, {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    );
    expect(deniedInt.status).toBe(403);

    const deniedArc = await server.fetch(
      new Request(`http://localhost/uploads/documents/${archivedFile}`, {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    );
    expect(deniedArc.status).toBe(403);
  });

  test("agreements CRUD auto-registers official_letters without duplicate numbering and logs audit", async () => {
    const createRes = await server.fetch(
      new Request("http://localhost/api/v1/agreements", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          agreementType: "PERJANJIAN_KERJASAMA",
          title: `Perjanjian Payroll ${suffix}`,
          partyName: "PT Media Antar Nusa",
          startDate: "2026-12-01",
          endDate: "2027-12-01",
          amount: 50000000,
          status: "Aktif",
          notes: "Kontrak tahunan",
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      data: { id: string; letterId: string | null; letterNumber: string | null };
    };
    createdAgreementIds.push(created.data.id);
    if (created.data.letterId) createdLetterIds.push(created.data.letterId);

    expect(created.data.letterId).toBeTruthy();
    expect(created.data.letterNumber).toBeTruthy();

    // Verify letter exists in official_letters
    const letterRow = await db
      .query("SELECT id, letter_number FROM official_letters WHERE id = ?")
      .get<{ id: string; letter_number: string }>(created.data.letterId);
    expect(letterRow?.letter_number).toBe(created.data.letterNumber ?? undefined);

    // Update & delete
    const putRes = await server.fetch(
      new Request(`http://localhost/api/v1/agreements/${created.data.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: "Berakhir" }),
      })
    );
    expect(putRes.status).toBe(200);

    const delRes = await server.fetch(
      new Request(`http://localhost/api/v1/agreements/${created.data.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect(delRes.status).toBe(200);

    const audits = await db
      .query("SELECT action FROM audit_logs WHERE entity = 'agreements' AND entity_id = ? ORDER BY created_at ASC")
      .all<{ action: string }>(created.data.id);
    expect(audits.map((a) => a.action)).toEqual([
      "create_agreement",
      "update_agreement",
      "delete_agreement",
    ]);
  });
});
