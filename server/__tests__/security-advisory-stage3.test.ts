import { expect, test, describe, beforeAll, afterAll } from "bun:test";
import { signTestToken as sign } from "./helpers/testAuth";
import { generateSync } from "otplib";
import server from "../index";
import db from "../db";
import { secretKey } from "../middleware";
import { generateSecret } from "../lib/totp";
import { REDACTED_SETTING_VALUE } from "../services/settingsService";

describe("Security Advisory GHSA-29wq-2776-wrm2 — Stage 3 (#5 & #6)", () => {
  const ts = Date.now();
  const ssoAdminId = `admin-sec3-sso-${ts}`;
  const ssoAdminEmail = `admin-sec3-sso-${ts}@example.com`;
  const ssoGoogleSub = `google-sec3-sub-${ts}`;
  const totpSecret = generateSecret();
  let viewerToken: string;
  let superadminToken: string;

  beforeAll(async () => {
    await import("../db");
    await db.run("DELETE FROM rate_limits");

    await db.run(
      `INSERT INTO admins (id, email, password, role, google_id, two_factor_enabled, totp_secret)
       VALUES (?, ?, '', 'admin', ?, TRUE, ?)`,
      [ssoAdminId, ssoAdminEmail, ssoGoogleSub, totpSecret]
    );

    viewerToken = await sign(
      {
        sub: `viewer-sec3-${ts}`,
        email: `viewer-sec3-${ts}@example.com`,
        role: "viewer",
        typ: "access",
        jti: crypto.randomUUID(),
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );

    superadminToken = await sign(
      {
        sub: `superadmin-sec3-${ts}`,
        email: `superadmin-sec3-${ts}@example.com`,
        role: "superadmin",
        typ: "access",
        jti: crypto.randomUUID(),
        exp: Math.floor(Date.now() / 1000) + 3600,
      },
      secretKey
    );
  });

  afterAll(async () => {
    await db.run("DELETE FROM admins WHERE id = ?", [ssoAdminId]);
    await db.run("DELETE FROM settings WHERE key = 'waWebhookToken'");
    await db.run("DELETE FROM audit_logs WHERE actor = ?", [`superadmin-sec3-${ts}@example.com`]);
  });

  // ===========================================================================
  // Finding #5: Google SSO 2FA Enforcement
  // ===========================================================================

  describe("Finding #5: Google SSO Admin 2FA", () => {
    async function postGoogleSso(extraBody: Record<string, unknown> = {}) {
      await db.run("DELETE FROM rate_limits");
      const originalFetch = globalThis.fetch;
      const oldClientId = process.env.GOOGLE_CLIENT_ID;
      try {
        process.env.GOOGLE_CLIENT_ID = "mock-client-id-stage3";
        globalThis.fetch = Object.assign(
          async (input: string | Request | URL, init?: RequestInit) => {
            if (input.toString().includes("oauth2.googleapis.com/tokeninfo")) {
              return new Response(
                JSON.stringify({
                  aud: "mock-client-id-stage3",
                  email_verified: "true",
                  email: ssoAdminEmail,
                  name: "2FA SSO Admin",
                  picture: "https://example.com/avatar.jpg",
                  sub: ssoGoogleSub,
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
              "x-forwarded-for": `sso-2fa-${crypto.randomUUID()}`,
            },
            body: JSON.stringify({ credential: "mock-google-token", ...extraBody }),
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

    test("Google SSO requires TOTP when admin has 2FA enabled (no token issued)", async () => {
      const res = await postGoogleSso();
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        success: boolean;
        requiresTotp?: boolean;
        data?: { token?: string; userId?: string };
      };
      expect(body.success).toBe(true);
      expect(body.requiresTotp).toBe(true);
      expect(body.data?.token).toBeUndefined();
      expect(body.data?.userId).toBe(ssoAdminId);
    });

    test("Google SSO rejects invalid TOTP code with 401", async () => {
      const res = await postGoogleSso({ token: "000000" });
      expect(res.status).toBe(401);
      const body = (await res.json()) as { success: boolean; data?: { token?: string } };
      expect(body.success).toBe(false);
      expect(body.data?.token).toBeUndefined();
    });

    test("Google SSO succeeds when valid TOTP code is provided", async () => {
      const validCode = generateSync({ secret: totpSecret });
      const res = await postGoogleSso({ token: validCode });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        success: boolean;
        requiresTotp?: boolean;
        data?: { token?: string; role?: string };
      };
      expect(body.success).toBe(true);
      expect(body.requiresTotp).toBeUndefined();
      expect(typeof body.data?.token).toBe("string");
      expect(body.data?.role).toBe("admin");
    });
  });

  // ===========================================================================
  // Finding #6: WA Webhook Token Exposure & Audit Log Redaction
  // ===========================================================================

  describe("Finding #6: WA Webhook Token Protection", () => {
    const secretWaToken = `wa-secret-token-${ts}`;

    test("PUT /api/v1/settings stores waWebhookToken in DB but redacts it from audit_logs", async () => {
      const putRes = await server.fetch(
        new Request("http://localhost/api/v1/settings", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${superadminToken}`,
          },
          body: JSON.stringify({
            waWebhookToken: secretWaToken,
          }),
        })
      );
      expect(putRes.status).toBe(200);

      // Verify raw value is saved in settings table
      const dbRow = await db
        .query("SELECT value FROM settings WHERE key = 'waWebhookToken'")
        .get<{ value: string }>();
      expect(dbRow?.value).toBe(secretWaToken);

      // Verify audit_logs does NOT contain the plaintext secret
      const auditRow = await db
        .query(
          "SELECT before, after FROM audit_logs WHERE actor = ? AND action = 'update_settings' ORDER BY created_at DESC LIMIT 1"
        )
        .get<{ before: unknown; after: unknown }>(`superadmin-sec3-${ts}@example.com`);
      expect(auditRow).not.toBeNull();
      const serialized = JSON.stringify(auditRow);
      expect(serialized).not.toContain(secretWaToken);
      expect(serialized).toContain(REDACTED_SETTING_VALUE);
    });

    test("GET /api/v1/settings never exposes waWebhookToken to viewer or superadmin", async () => {
      // Viewer (read:settings only)
      const viewerRes = await server.fetch(
        new Request("http://localhost/api/v1/settings", {
          headers: { Authorization: `Bearer ${viewerToken}` },
        })
      );
      expect(viewerRes.status).toBe(200);
      const viewerBody = (await viewerRes.json()) as { data: Record<string, string> };
      expect(viewerBody.data.waWebhookToken).toBeUndefined();
      expect(viewerBody.data.waWebhookTokenConfigured).toBeUndefined();
      expect(JSON.stringify(viewerBody)).not.toContain(secretWaToken);

      // Superadmin (update:settings) sees configured flag only, never raw token
      const adminRes = await server.fetch(
        new Request("http://localhost/api/v1/settings", {
          headers: { Authorization: `Bearer ${superadminToken}` },
        })
      );
      expect(adminRes.status).toBe(200);
      const adminBody = (await adminRes.json()) as { data: Record<string, string> };
      expect(adminBody.data.waWebhookToken).toBeUndefined();
      expect(adminBody.data.waWebhookTokenConfigured).toBe("true");
      expect(JSON.stringify(adminBody)).not.toContain(secretWaToken);
    });

    test("PUT /api/v1/settings preserves existing waWebhookToken when submitted empty or redacted", async () => {
      const putRes = await server.fetch(
        new Request("http://localhost/api/v1/settings", {
          method: "PUT",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${superadminToken}`,
          },
          body: JSON.stringify({
            waWebhookToken: "",
          }),
        })
      );
      expect(putRes.status).toBe(200);

      const dbRow = await db
        .query("SELECT value FROM settings WHERE key = 'waWebhookToken'")
        .get<{ value: string }>();
      expect(dbRow?.value).toBe(secretWaToken);
    });
  });
});
