import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { decode } from "hono/jwt";
import { signTestToken as sign } from "./helpers/testAuth";
import server from "../index";
import db from "../db";
import { secretKey } from "../middleware";

describe("Security Advisory GHSA-29wq-2776-wrm2 — Stage 2 (#3 & #4)", () => {
  const ts = Date.now();
  const memberId = `mem-sec2-${ts}`;
  const memberEmail = `member-sec2-${ts}@example.com`;
  let viewerToken: string;
  let adminToken: string;
  let origSsoAutoRegister: string | null = null;
  let origSsoAllowedDomains: string | null = null;

  beforeAll(async () => {
    await import("../db");
    await db.run("DELETE FROM rate_limits");

    const regRow = await db
      .query("SELECT value FROM settings WHERE key = 'ssoAutoRegister'")
      .get<{ value: string }>();
    const domRow = await db
      .query("SELECT value FROM settings WHERE key = 'ssoAllowedDomains'")
      .get<{ value: string }>();
    origSsoAutoRegister = regRow?.value ?? null;
    origSsoAllowedDomains = domRow?.value ?? null;

    await db.run(
      `INSERT INTO members (id, name, role, status, joinDate, simpananPokok, simpananWajib, simpananSukarela, totalSavings, email)
       VALUES (?, ?, 'Anggota', 'Aktif', '2026-01-01', 100000, 50000, 0, 150000, ?)`,
      [memberId, "Anggota Uji Stage2", memberEmail]
    );

    viewerToken = await sign(
      {
        sub: `viewer-sec2-${ts}`,
        email: `viewer-sec2-${ts}@example.com`,
        role: "viewer",
        typ: "access",
        jti: crypto.randomUUID(),
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    adminToken = await sign(
      {
        sub: `admin-sec2-${ts}`,
        email: `admin-sec2-${ts}@example.com`,
        role: "admin",
        typ: "access",
        jti: crypto.randomUUID(),
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );
  });

  afterAll(async () => {
    await db.run("DELETE FROM members WHERE id = ?", [memberId]);
    await db.run("DELETE FROM admins WHERE email LIKE ?", [`sso-sec2-${ts}-%`]);
    if (origSsoAutoRegister !== null) {
      await db.run("UPDATE settings SET value = ? WHERE key = 'ssoAutoRegister'", [origSsoAutoRegister]);
    }
    if (origSsoAllowedDomains !== null) {
      await db.run("UPDATE settings SET value = ? WHERE key = 'ssoAllowedDomains'", [origSsoAllowedDomains]);
    }
  });

  // ===========================================================================
  // Finding #3: Member Impersonation Hardening
  // ===========================================================================

  describe("Finding #3: Member Impersonation", () => {
    test("viewer is forbidden from impersonating a member (403)", async () => {
      const res = await server.fetch(
        new Request(`http://localhost/api/v1/members/${memberId}/impersonate`, {
          method: "POST",
          headers: { Authorization: `Bearer ${viewerToken}` },
        })
      );
      expect(res.status).toBe(403);
      const body = (await res.json()) as { success: boolean; message: string };
      expect(body.success).toBe(false);
      expect(body.message).toContain("impersonate:members");
    });

    test("admin impersonation token has jti + preview=true, allows GET, and blocks non-GET mutations", async () => {
      const impRes = await server.fetch(
        new Request(`http://localhost/api/v1/members/${memberId}/impersonate`, {
          method: "POST",
          headers: { Authorization: `Bearer ${adminToken}` },
        })
      );
      expect(impRes.status).toBe(200);
      const impBody = (await impRes.json()) as {
        success: boolean;
        data: { token: string; memberId: string };
      };
      const previewToken = impBody.data.token;
      expect(previewToken).toBeDefined();

      const decoded = decode(previewToken);
      expect(decoded.payload.preview).toBe(true);
      expect(decoded.payload.typ).toBe("access");
      expect(typeof decoded.payload.jti).toBe("string");
      expect(String(decoded.payload.jti).length).toBeGreaterThan(0);

      // GET portal profile should work in preview mode
      const getRes = await server.fetch(
        new Request("http://localhost/api/v1/portal/profile", {
          headers: { Authorization: `Bearer ${previewToken}` },
        })
      );
      expect(getRes.status).toBe(200);

      // Non-GET write action on portal must be rejected (403)
      const postLoanRes = await server.fetch(
        new Request("http://localhost/api/v1/portal/loans/apply", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${previewToken}`,
          },
          body: JSON.stringify({
            amount: 1000000,
            tenor: 6,
            purpose: "Unauthorized preview write",
            attachmentUrl: "/uploads/loans/test.pdf",
          }),
        })
      );
      expect(postLoanRes.status).toBe(403);
      const postLoanBody = (await postLoanRes.json()) as { success: boolean; message: string };
      expect(postLoanBody.success).toBe(false);
      expect(postLoanBody.message).toContain("read-only");

      // Non-GET upload action must also be rejected (403)
      const uploadRes = await server.fetch(
        new Request("http://localhost/api/v1/upload/loan-attachment", {
          method: "POST",
          headers: { Authorization: `Bearer ${previewToken}` },
        })
      );
      expect(uploadRes.status).toBe(403);
    });
  });

  // ===========================================================================
  // Finding #4: SSO Auto-Register Default False & Domain Whitelist
  // ===========================================================================

  describe("Finding #4: SSO Auto-Register & Domain Whitelist", () => {
    async function attemptGoogleSso(email: string, sub: string) {
      await db.run("DELETE FROM rate_limits");
      const originalFetch = globalThis.fetch;
      const oldClientId = process.env.GOOGLE_CLIENT_ID;
      try {
        process.env.GOOGLE_CLIENT_ID = "mock-client-id-stage2";
        globalThis.fetch = Object.assign(
          async (input: string | Request | URL, init?: RequestInit) => {
            if (input.toString().includes("oauth2.googleapis.com/tokeninfo")) {
              return new Response(
                JSON.stringify({
                  aud: "mock-client-id-stage2",
                  email_verified: "true",
                  email,
                  name: "SSO Stage2 User",
                  picture: "https://example.com/avatar.jpg",
                  sub,
                }),
                { status: 200 }
              );
            }
            return originalFetch(input, init);
          },
          { preconnect: originalFetch.preconnect }
        );

        return await server.fetch(
          new Request("http://localhost/api/v1/auth/google", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": `sso-sec2-${crypto.randomUUID()}`,
            },
            body: JSON.stringify({ credential: "mock-google-token" }),
          })
        );
      } finally {
        globalThis.fetch = originalFetch;
        if (oldClientId === undefined) {
          delete process.env.GOOGLE_CLIENT_ID;
        } else {
          process.env.GOOGLE_CLIENT_ID = oldClientId;
        }
      }
    }

    test("ssoAutoRegister defaults to false after migrations", async () => {
      expect(origSsoAutoRegister).toBe("false");
    });

    test("blocks unregistered Google account when ssoAutoRegister is false", async () => {
      await db.run("UPDATE settings SET value = 'false' WHERE key = 'ssoAutoRegister'");
      const res = await attemptGoogleSso(`sso-sec2-${ts}-blocked@gmail.com`, `gsub-blocked-${ts}`);
      expect(res.status).toBe(403);
    });

    test("blocks unregistered Google account when ssoAutoRegister is true but whitelist is empty", async () => {
      await db.run("UPDATE settings SET value = 'true' WHERE key = 'ssoAutoRegister'");
      await db.run(
        "INSERT INTO settings (key, value) VALUES ('ssoAllowedDomains', '') ON CONFLICT (key) DO UPDATE SET value = ''"
      );
      const res = await attemptGoogleSso(`sso-sec2-${ts}-emptywl@gmail.com`, `gsub-emptywl-${ts}`);
      expect(res.status).toBe(403);
    });

    test("enforces domain whitelist when ssoAutoRegister is true", async () => {
      await db.run("UPDATE settings SET value = 'true' WHERE key = 'ssoAutoRegister'");
      await db.run(
        "INSERT INTO settings (key, value) VALUES ('ssoAllowedDomains', 'koperasi.co.id, company.example.com') ON CONFLICT (key) DO UPDATE SET value = 'koperasi.co.id, company.example.com'"
      );

      // Non-whitelisted domain must be rejected
      const deniedRes = await attemptGoogleSso(`sso-sec2-${ts}-ext@gmail.com`, `gsub-ext-${ts}`);
      expect(deniedRes.status).toBe(403);

      // Whitelisted domain is allowed and auto-registered as viewer
      const allowedEmail = `sso-sec2-${ts}-ok@company.example.com`;
      const allowedRes = await attemptGoogleSso(allowedEmail, `gsub-ok-${ts}`);
      expect(allowedRes.status).toBe(200);
      const body = (await allowedRes.json()) as { success: boolean; data: { role: string } };
      expect(body.success).toBe(true);
      expect(body.data.role).toBe("viewer");
    });
  });
});
