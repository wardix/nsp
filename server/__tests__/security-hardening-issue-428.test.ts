import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { sign } from "hono/jwt";
import server from "../index";
import db from "../db";
import { secretKey, validateJwtSecret, clearRateLimit } from "../middleware";
import { generateSecret, hashRecoveryCodes, consumeRecoveryCode, hashRecoveryCode } from "../lib/totp";
import { createHardenLegacySecretsMigration } from "../migrations/0056_harden_legacy_secrets";
import { NotificationService } from "../services/notificationService";
import { signTestToken } from "./helpers/testAuth";

const originalFetch = globalThis.fetch;

describe("Security Hardening Follow-up (Issue #428)", () => {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const adminId = `admin-428-${suffix}`;
  const adminEmail = `admin428-${suffix}@example.com`;
  const viewerId = `viewer-428-${suffix}`;
  const viewerEmail = `viewer428-${suffix}@example.com`;
  const ssoAdminId = `sso-admin-428-${suffix}`;
  const ssoAdminEmail = `sso428-${suffix}@example.com`;
  const ssoAdminSub = `google-sub-428-${suffix}`;
  const ssoSecret = generateSecret();
  const ssoRecoveryPlain = ["REC11111", "REC22222"];

  let adminToken = "";
  let viewerToken = "";
  let memberToken = "";

  beforeAll(async () => {
    await db.run(
      `INSERT INTO admins (id, email, password, role, token_version)
       VALUES (?, ?, '', 'admin', 0)`,
      [adminId, adminEmail]
    );
    await db.run(
      `INSERT INTO admins (id, email, password, role, token_version)
       VALUES (?, ?, '', 'viewer', 0)`,
      [viewerId, viewerEmail]
    );
    await db.run(
      `INSERT INTO admins (id, email, password, role, google_id, two_factor_enabled, totp_secret, recovery_codes, token_version)
       VALUES (?, ?, '', 'admin', ?, true, ?, ?, 0)`,
      [
        ssoAdminId,
        ssoAdminEmail,
        ssoAdminSub,
        ssoSecret,
        JSON.stringify(hashRecoveryCodes(ssoRecoveryPlain)),
      ]
    );

    const exp = Math.floor(Date.now() / 1000) + 3600;
    adminToken = await signTestToken({ sub: adminId, email: adminEmail, role: "admin", exp });
    viewerToken = await signTestToken({ sub: viewerId, email: viewerEmail, role: "viewer", exp });
    memberToken = await signTestToken({ sub: `member-428-${suffix}`, role: "member", exp });
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    await db.run("DELETE FROM admins WHERE id IN (?, ?, ?)", [adminId, viewerId, ssoAdminId]);
    await clearRateLimit(`admin-sso-totp:failed:email:${ssoAdminEmail}`);
  });

  // 1. Strict authMiddleware typ === 'access' and admin ver claim
  describe("1. authMiddleware strict typ & admin ver enforcement", () => {
    test("rejects legacy admin token without typ claim (401)", async () => {
      const legacyAdminToken = await sign(
        { sub: adminId, email: adminEmail, role: "admin", ver: 0, exp: Math.floor(Date.now() / 1000) + 3600 },
        secretKey
      );
      const res = await server.fetch(
        new Request("http://localhost/api/v1/stats", {
          headers: { Authorization: `Bearer ${legacyAdminToken}` },
        })
      );
      expect(res.status).toBe(401);
    });

    test("rejects legacy member token without typ claim (401)", async () => {
      const legacyMemberToken = await sign(
        { sub: `member-legacy-${suffix}`, role: "member", exp: Math.floor(Date.now() / 1000) + 3600 },
        secretKey
      );
      const res = await server.fetch(
        new Request("http://localhost/api/v1/portal/profile", {
          headers: { Authorization: `Bearer ${legacyMemberToken}` },
        })
      );
      expect(res.status).toBe(401);
    });

    test("rejects admin token with typ='access' but missing ver claim (401)", async () => {
      const noVerAdminToken = await sign(
        { sub: adminId, email: adminEmail, role: "admin", typ: "access", exp: Math.floor(Date.now() / 1000) + 3600 },
        secretKey
      );
      const res = await server.fetch(
        new Request("http://localhost/api/v1/stats", {
          headers: { Authorization: `Bearer ${noVerAdminToken}` },
        })
      );
      expect(res.status).toBe(401);
    });

    test("accepts admin token with typ='access' and valid ver (200)", async () => {
      const res = await server.fetch(
        new Request("http://localhost/api/v1/stats", {
          headers: { Authorization: `Bearer ${adminToken}` },
        })
      );
      expect(res.status).toBe(200);
    });
  });

  // 2. Migration 0056: hash plaintext recovery codes + scrub waWebhookToken in audit_logs
  describe("2. Migration 0056 legacy secret hardening", () => {
    test("hashes legacy plaintext recovery codes and scrubs waWebhookToken in audit_logs idempotently", async () => {
      const legacyAdminId = `legacy-mig-428-${suffix}`;
      const auditId = `audit-mig-428-${suffix}`;
      const alreadyHashed = hashRecoveryCode("ALREADY1");

      try {
        await db.run(
          `INSERT INTO admins (id, email, password, role, recovery_codes, token_version)
           VALUES (?, ?, '', 'admin', ?, 0)`,
          [legacyAdminId, `${legacyAdminId}@example.com`, JSON.stringify(["PLAIN123", alreadyHashed])]
        );
        await db.run(
          `INSERT INTO audit_logs (id, actor, action, entity, entity_id, before, after, ip, created_at)
           VALUES (?, 'admin@example.com', 'update_settings', 'settings', NULL, ?, ?, '127.0.0.1', CURRENT_TIMESTAMP)`,
          [
            auditId,
            JSON.stringify({ waWebhookToken: "old-secret-token", coopName: "Koperasi" }),
            JSON.stringify({ waWebhookToken: "new-secret-token", coopName: "Koperasi Baru" }),
          ]
        );

        const migration = createHardenLegacySecretsMigration(db);
        await migration.up();
        // Run a second time to verify idempotency
        await migration.up();

        const adminRow = await db
          .query("SELECT recovery_codes FROM admins WHERE id = ?")
          .get<{ recovery_codes: string }>(legacyAdminId);
        expect(adminRow).toBeTruthy();
        const storedCodes = JSON.parse(adminRow!.recovery_codes) as string[];
        expect(storedCodes).toHaveLength(2);
        expect(storedCodes[0]).toBe(hashRecoveryCode("PLAIN123"));
        expect(storedCodes[1]).toBe(alreadyHashed);
        expect(consumeRecoveryCode(adminRow!.recovery_codes, "PLAIN123").valid).toBe(true);

        const auditRow = await db
          .query("SELECT before, after FROM audit_logs WHERE id = ?")
          .get<{ before: Record<string, unknown> | string; after: Record<string, unknown> | string }>(auditId);
        expect(auditRow).toBeTruthy();
        const beforeObj = typeof auditRow!.before === "string" ? JSON.parse(auditRow!.before) : auditRow!.before;
        const afterObj = typeof auditRow!.after === "string" ? JSON.parse(auditRow!.after) : auditRow!.after;
        expect(beforeObj.waWebhookToken).toBe("[REDACTED]");
        expect(beforeObj.coopName).toBe("Koperasi");
        expect(afterObj.waWebhookToken).toBe("[REDACTED]");
        expect(afterObj.coopName).toBe("Koperasi Baru");
      } finally {
        await db.run("DELETE FROM admins WHERE id = ?", [legacyAdminId]);
        await db.run("DELETE FROM audit_logs WHERE id = ?", [auditId]);
      }
    });
  });

  // 3. Google SSO 2FA rate limiting + recovery code support
  describe("3. Google SSO 2FA rate limit & recovery code", () => {
    test("rate limits failed TOTP attempts per account and supports single-use recovery codes", async () => {
      const prevClientId = process.env.GOOGLE_CLIENT_ID;
      process.env.GOOGLE_CLIENT_ID = "test-google-client-428";
      const prevRateLimit = process.env.RATE_LIMIT_ENABLED;
      const prevBypass = process.env.BYPASS_RATE_LIMIT;
      process.env.RATE_LIMIT_ENABLED = "true";
      delete process.env.BYPASS_RATE_LIMIT;

      globalThis.fetch = Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (url.includes("oauth2.googleapis.com/tokeninfo")) {
            return new Response(
              JSON.stringify({
                sub: ssoAdminSub,
                email: ssoAdminEmail,
                email_verified: "true",
                name: "SSO Admin 428",
                picture: "",
                aud: "test-google-client-428",
                iss: "https://accounts.google.com",
              }),
              { status: 200, headers: { "Content-Type": "application/json" } }
            );
          }
          return originalFetch(input, init);
        },
        originalFetch
      ) as typeof fetch;

      try {
        await clearRateLimit(`admin-sso-totp:failed:email:${ssoAdminEmail}`);

        // 5 failed TOTP attempts from distinct IPs -> all 401
        for (let i = 1; i <= 5; i++) {
          const ip = `10.42.8.${i}`;
          await clearRateLimit(`sso:${ip}`);
          const res = await server.fetch(
            new Request("http://localhost/api/v1/auth/google", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-forwarded-for": ip,
              },
              body: JSON.stringify({ credential: "fake-id-token", token: "000000" }),
            })
          );
          expect(res.status).toBe(401);
        }

        // 6th attempt from a fresh IP -> 429 per-account TOTP rate limit
        const ip6 = "10.42.8.6";
        await clearRateLimit(`sso:${ip6}`);
        const blockedRes = await server.fetch(
          new Request("http://localhost/api/v1/auth/google", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": ip6,
            },
            body: JSON.stringify({ credential: "fake-id-token", token: "000000" }),
          })
        );
        expect(blockedRes.status).toBe(429);

        // Clear account rate limit and verify recovery code works once
        await clearRateLimit(`admin-sso-totp:failed:email:${ssoAdminEmail}`);
        const ip7 = "10.42.8.7";
        await clearRateLimit(`sso:${ip7}`);
        const recRes = await server.fetch(
          new Request("http://localhost/api/v1/auth/google", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": ip7,
            },
            body: JSON.stringify({ credential: "fake-id-token", recoveryCode: "REC11111" }),
          })
        );
        expect(recRes.status).toBe(200);
        const recBody = (await recRes.json()) as { success: boolean; data?: { token?: string } };
        expect(recBody.success).toBe(true);
        expect(recBody.data?.token).toBeTruthy();

        // Reusing the consumed recovery code must fail with 401
        const ip8 = "10.42.8.8";
        await clearRateLimit(`sso:${ip8}`);
        const reuseRes = await server.fetch(
          new Request("http://localhost/api/v1/auth/google", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": ip8,
            },
            body: JSON.stringify({ credential: "fake-id-token", recoveryCode: "REC11111" }),
          })
        );
        expect(reuseRes.status).toBe(401);
      } finally {
        globalThis.fetch = originalFetch;
        if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
        else process.env.GOOGLE_CLIENT_ID = prevClientId;
        if (prevRateLimit === undefined) delete process.env.RATE_LIMIT_ENABLED;
        else process.env.RATE_LIMIT_ENABLED = prevRateLimit;
        if (prevBypass !== undefined) process.env.BYPASS_RATE_LIMIT = prevBypass;
      }
    });
  });

  // 4. CRON_SECRET required in all environments (no default-cron-secret fallback)
  describe("4. CRON_SECRET required without default fallback", () => {
    test("returns 500 when CRON_SECRET is unset even in non-production", async () => {
      const prevCron = process.env.CRON_SECRET;
      const prevEnv = process.env.NODE_ENV;
      delete process.env.CRON_SECRET;
      process.env.NODE_ENV = "development";
      try {
        const res = await server.fetch(
          new Request("http://localhost/api/v1/cron/due-dates", {
            method: "POST",
            headers: { Authorization: "Bearer default-cron-secret" },
          })
        );
        expect(res.status).toBe(500);
      } finally {
        if (prevCron !== undefined) process.env.CRON_SECRET = prevCron;
        if (prevEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevEnv;
      }
    });
  });

  // 5. /health hides DB error details
  describe("5. /health does not leak DB error message", () => {
    test("returns generic unhealthy JSON without database error message", async () => {
      const origQuery = db.query.bind(db);
      const origConsoleError = console.error;
      console.error = () => {};
      (db as unknown as { query: typeof db.query }).query = (() => ({
        get: async () => {
          throw new Error('password authentication failed for user "pg_internal_secret"');
        },
      })) as unknown as typeof db.query;

      try {
        const res = await server.fetch(new Request("http://localhost/health"));
        expect(res.status).toBe(500);
        const body = (await res.json()) as Record<string, unknown>;
        expect(body.status).toBe("unhealthy");
        expect(body.database).toBe("error");
        expect(body.message).toBeUndefined();
        expect(JSON.stringify(body)).not.toContain("pg_internal_secret");
      } finally {
        (db as unknown as { query: typeof db.query }).query = origQuery;
        console.error = origConsoleError;
      }
    });
  });

  // 6. /doc and /openapi.* restricted in production
  describe("6. OpenAPI docs restricted in production", () => {
    test("blocks unauthenticated and non-admin in production, allows admin", async () => {
      const prevEnv = process.env.NODE_ENV;
      process.env.NODE_ENV = "production";
      try {
        for (const path of ["/openapi.json", "/openapi.yaml", "/doc"]) {
          const unauthRes = await server.fetch(new Request(`http://localhost${path}`));
          expect(unauthRes.status).toBe(401);

          const viewerRes = await server.fetch(
            new Request(`http://localhost${path}`, {
              headers: { Authorization: `Bearer ${viewerToken}` },
            })
          );
          expect(viewerRes.status).toBe(403);

          const memberRes = await server.fetch(
            new Request(`http://localhost${path}`, {
              headers: { Authorization: `Bearer ${memberToken}` },
            })
          );
          expect(memberRes.status).toBe(403);

          const adminRes = await server.fetch(
            new Request(`http://localhost${path}`, {
              headers: { Authorization: `Bearer ${adminToken}` },
            })
          );
          expect(adminRes.status).toBe(200);
        }
      } finally {
        if (prevEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = prevEnv;
      }
    });
  });

  // 7. JWT_SECRET minimum length validation
  describe("7. JWT_SECRET minimum length enforcement", () => {
    test("rejects empty or short JWT_SECRET (< 32 chars) and accepts >= 32 chars", () => {
      expect(() => validateJwtSecret("")).toThrow("JWT_SECRET environment variable is required");
      expect(() => validateJwtSecret("short-secret-123")).toThrow("at least 32 characters");
      expect(() => validateJwtSecret("a".repeat(31))).toThrow("at least 32 characters");
      const valid = "a".repeat(32);
      expect(validateJwtSecret(valid)).toBe(valid);
    });
  });

  // 8. Upload route bodyLimit rejects oversized payloads before parseBody()
  describe("8. Upload bodyLimit middleware", () => {
    test("rejects oversized upload payload with 413 before parseBody", async () => {
      const oversizedBytes = new Uint8Array(10 * 1024 * 1024 + 512 * 1024); // 10.5 MB
      const res = await server.fetch(
        new Request("http://localhost/api/v1/upload/loan-attachment", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${adminToken}`,
            "Content-Type": "application/octet-stream",
            "Content-Length": String(oversizedBytes.byteLength),
          },
          body: oversizedBytes,
        })
      );
      expect(res.status).toBe(413);
    });
  });

  // 9. Mobile OTP endpoints rate limiting
  describe("9. Mobile OTP endpoints rate limit", () => {
    test("rate limits /api/auth/otp/request and /api/auth/otp/verify locally", async () => {
      const prevRateLimit = process.env.RATE_LIMIT_ENABLED;
      const prevBypass = process.env.BYPASS_RATE_LIMIT;
      process.env.RATE_LIMIT_ENABLED = "true";
      delete process.env.BYPASS_RATE_LIMIT;

      const otpEmail = `otp-428-${suffix}@example.com`;
      const otpIp = "10.42.9.1";

      globalThis.fetch = Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
          if (url.includes("/otp/request") || url.includes("otp")) {
            return new Response(JSON.stringify({ message: "ok" }), {
              status: 200,
              headers: { "Content-Type": "application/json" },
            });
          }
          return originalFetch(input, init);
        },
        originalFetch
      ) as typeof fetch;

      try {
        await clearRateLimit(`mobile-otp-req:ip:${otpIp}`);
        await clearRateLimit(`mobile-otp-req:email:${otpEmail}`);
        await clearRateLimit(`mobile-otp-verify:ip:${otpIp}`);
        await clearRateLimit(`mobile-otp-verify:email:${otpEmail}`);

        // 3 OTP requests allowed for same email; 4th must return 429
        for (let i = 0; i < 3; i++) {
          const res = await server.fetch(
            new Request("http://localhost/api/auth/otp/request", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-forwarded-for": otpIp,
              },
              body: JSON.stringify({ email: otpEmail }),
            })
          );
          expect(res.status).not.toBe(429);
        }

        const limitedReq = await server.fetch(
          new Request("http://localhost/api/auth/otp/request", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": otpIp,
            },
            body: JSON.stringify({ email: otpEmail }),
          })
        );
        expect(limitedReq.status).toBe(429);

        // 5 OTP verify attempts allowed for same email; 6th must return 429
        for (let i = 0; i < 5; i++) {
          const res = await server.fetch(
            new Request("http://localhost/api/auth/otp/verify", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-forwarded-for": otpIp,
              },
              body: JSON.stringify({ email: otpEmail, otp: "123456" }),
            })
          );
          expect(res.status).not.toBe(429);
        }

        const limitedVerify = await server.fetch(
          new Request("http://localhost/api/auth/otp/verify", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": otpIp,
            },
            body: JSON.stringify({ email: otpEmail, otp: "123456" }),
          })
        );
        expect(limitedVerify.status).toBe(429);
      } finally {
        globalThis.fetch = originalFetch;
        await clearRateLimit(`mobile-otp-req:ip:${otpIp}`);
        await clearRateLimit(`mobile-otp-req:email:${otpEmail}`);
        await clearRateLimit(`mobile-otp-verify:ip:${otpIp}`);
        await clearRateLimit(`mobile-otp-verify:email:${otpEmail}`);
        if (prevRateLimit === undefined) delete process.env.RATE_LIMIT_ENABLED;
        else process.env.RATE_LIMIT_ENABLED = prevRateLimit;
        if (prevBypass !== undefined) process.env.BYPASS_RATE_LIMIT = prevBypass;
      }
    });
  });

  // 10. Reduced PII logging in NotificationService
  describe("10. Reduced PII logging in NotificationService", () => {
    test("masks recipient email/phone and omits message body from console logs", async () => {
      const logs: string[] = [];
      const origLog = console.log;
      console.log = (...args: unknown[]) => {
        logs.push(args.map(String).join(" "));
      };
      try {
        await NotificationService.sendEmail(
          "budi.santoso@example.com",
          "Pengingat Angsuran",
          "Halo Budi Santoso, angsuran Anda Rp 5.000.000 jatuh tempo."
        );
        await NotificationService.sendWhatsApp(
          "081234567890",
          "Halo Budi Santoso, tunggakan rahasia Rp 5.000.000"
        );
      } finally {
        console.log = origLog;
      }

      const combined = logs.join("\n");
      expect(combined).not.toContain("budi.santoso@example.com");
      expect(combined).not.toContain("Rp 5.000.000");
      expect(combined).not.toContain("Halo Budi Santoso");
      expect(combined).not.toContain("081234567890");
      expect(combined).toContain("b***@example.com");
      expect(combined).toContain("****7890");
    });
  });
});
