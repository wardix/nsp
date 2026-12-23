import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { signTestToken as sign } from "../__tests__/helpers/testAuth";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import server from "../index";
import { secretKey } from "../middleware";
import db from "../db";

describe("Legal & Governance Documents API (#403)", () => {
  const suffix = Date.now().toString().slice(-6);
  const adminId = `adm-doc-${suffix}`;
  const adminEmail = `adm_doc_${suffix}@example.com`;
  const viewerId = `view-doc-${suffix}`;
  const viewerEmail = `view_doc_${suffix}@example.com`;
  const memberId = `mem-doc-${suffix}`;
  const testFilename = `test_legal_${suffix}.pdf`;
  const testFilePath = join(process.cwd(), "uploads", "documents", testFilename);
  const createdDocIds: string[] = [];

  let adminToken: string;
  let viewerToken: string;
  let memberToken: string;

  beforeAll(async () => {
    await db.run(
      `INSERT INTO admins (id, email, password, role, name) VALUES (?, ?, 'secret', 'admin', ?)`,
      [adminId, adminEmail, `Admin Doc ${suffix}`]
    );
    await db.run(
      `INSERT INTO admins (id, email, password, role, name) VALUES (?, ?, 'secret', 'viewer', ?)`,
      [viewerId, viewerEmail, `Viewer Doc ${suffix}`]
    );
    const exp = Math.floor(Date.now() / 1000) + 3600;
    adminToken = await sign({ sub: adminId, email: adminEmail, role: "admin", exp }, secretKey);
    viewerToken = await sign({ sub: viewerId, email: viewerEmail, role: "viewer", exp }, secretKey);
    memberToken = await sign({ sub: memberId, role: "member", memberId, exp }, secretKey);

    const docsDir = join(process.cwd(), "uploads", "documents");
    if (!existsSync(docsDir)) mkdirSync(docsDir, { recursive: true });
    await Bun.write(testFilePath, new TextEncoder().encode("%PDF-1.4\n%test\n"));
  });

  afterAll(async () => {
    for (const id of createdDocIds) {
      await db.run("DELETE FROM legal_documents WHERE id = ?", [id]);
    }
    await db.run("DELETE FROM audit_logs WHERE actor = ?", [adminEmail]);
    await db.run("DELETE FROM admins WHERE id IN (?, ?)", [adminId, viewerId]);
    if (existsSync(testFilePath)) unlinkSync(testFilePath);
  });

  test("enforces permissions, CRUD lifecycle, audit_logs, and protected file access", async () => {
    // 1. Viewer cannot create (403)
    const viewerCreate = await server.fetch(
      new Request("http://localhost/api/v1/documents", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${viewerToken}`,
        },
        body: JSON.stringify({
          category: "legalitas",
          subType: "akta_pendirian",
          title: "Akta Test",
          fileUrl: `/uploads/documents/${testFilename}`,
          fileName: testFilename,
        }),
      })
    );
    expect(viewerCreate.status).toBe(403);

    // 2. Admin creates document -> 201
    const createRes = await server.fetch(
      new Request("http://localhost/api/v1/documents", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          category: "legalitas",
          subType: "izin_simpan_pinjam",
          title: `Izin Usaha Simpan Pinjam ${suffix}`,
          documentNumber: `ISP-${suffix}`,
          version: "v1.0",
          issuedDate: "2026-01-01",
          expiresAt: "2028-01-01",
          status: "Aktif",
          isMemberVisible: false,
          fileUrl: `/uploads/documents/${testFilename}`,
          fileName: testFilename,
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as { data: { id: string; title: string } };
    const docId = createdJson.data.id;
    createdDocIds.push(docId);

    // 3. Viewer can list (200)
    const listRes = await server.fetch(
      new Request(`http://localhost/api/v1/documents?category=legalitas&search=${suffix}`, {
        headers: { Authorization: `Bearer ${viewerToken}` },
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { data: Array<{ id: string }> };
    expect(listJson.data.some((d) => d.id === docId)).toBe(true);

    // 4. Admin updates version and status -> 200
    const updateRes = await server.fetch(
      new Request(`http://localhost/api/v1/documents/${docId}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ version: "v2.0", status: "Arsip" }),
      })
    );
    expect(updateRes.status).toBe(200);
    const updatedJson = (await updateRes.json()) as { data: { version: string; status: string } };
    expect(updatedJson.data.version).toBe("v2.0");
    expect(updatedJson.data.status).toBe("Arsip");

    // 5. Protected file access: 401 without token, 403 for member, 200 for viewer/admin
    const unauthFile = await server.fetch(new Request(`http://localhost/uploads/documents/${testFilename}`));
    expect(unauthFile.status).toBe(401);

    const memberFile = await server.fetch(
      new Request(`http://localhost/uploads/documents/${testFilename}`, {
        headers: { Authorization: `Bearer ${memberToken}` },
      })
    );
    expect(memberFile.status).toBe(403);

    const viewerFile = await server.fetch(
      new Request(`http://localhost/uploads/documents/${testFilename}`, {
        headers: { Authorization: `Bearer ${viewerToken}` },
      })
    );
    expect(viewerFile.status).toBe(200);

    // 6. Admin soft-deletes -> 200
    const delRes = await server.fetch(
      new Request(`http://localhost/api/v1/documents/${docId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    );
    expect(delRes.status).toBe(200);

    // 7. Verify audit_logs recorded create, update, delete
    const audits = await db
      .query("SELECT action FROM audit_logs WHERE entity = 'legal_documents' AND entity_id = ? ORDER BY created_at ASC")
      .all<{ action: string }>(docId);
    expect(audits.map((a) => a.action)).toEqual([
      "create_legal_document",
      "update_legal_document",
      "delete_legal_document",
    ]);
  });
});
