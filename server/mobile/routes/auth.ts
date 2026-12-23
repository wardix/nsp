import { randomBytes, createHash } from "node:crypto";
import { Hono, type Context } from "hono";
import { z } from "zod";
import { zValidator } from "../support/validator.js";
import { sql } from "../db/index.js";
import { authMiddleware } from "../middleware/auth.js";
import { NusanetSsoClient, type SsoIdentity } from "../services/nusanet-sso.js";
import { SsoException } from "../domain/exceptions.js";
import { formatEmployee } from "../support/resources.js";
import { mockReviewStore } from "../services/mock-review.js";
import { checkRateLimit, clearRateLimit } from "../../middleware/index.js";
import { getClientIp } from "../../lib/audit.js";

const authRouter = new Hono();
const sso = new NusanetSsoClient();

async function issueToken(employeeId: number, deviceName: string): Promise<string> {
  const plainToken = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(plainToken).digest("hex");

  const [row] = await sql`
    INSERT INTO personal_access_tokens (
      tokenable_type,
      tokenable_id,
      name,
      token,
      abilities,
      created_at,
      updated_at
    ) VALUES (
      'App\\Models\\Employee',
      ${employeeId},
      ${deviceName},
      ${tokenHash},
      '["*"]'::jsonb,
      NOW(),
      NOW()
    )
    RETURNING id
  `;

  return `${row.id}|${plainToken}`;
}

async function authenticateIdentity(identity: SsoIdentity, deviceName?: string) {
  // Play Store Review Account: In-memory mock bypass (never touches the database)
  if (mockReviewStore.isReviewEmail(identity.email)) {
    const plainToken = `mock_review_${randomBytes(24).toString("hex")}`;
    const token = `999999|${plainToken}`;
    mockReviewStore.registerToken(plainToken);

    const mockEmp = mockReviewStore.getEmployee();
    return {
      token,
      refresh_token: `mock_refresh_${randomBytes(24).toString("hex")}`,
      expires_in: 1728000,
      employee: formatEmployee(mockEmp),
    };
  }

  // Query employees joined with employers
  let employees: Parameters<typeof formatEmployee>[0][] = [];
  if (identity.subjectId) {
    employees = await sql`
      SELECT e.*, row_to_json(em.*) AS employer
      FROM employees e
      JOIN employers em ON em.id = e.employer_id
      WHERE e.sso_subject_id = ${identity.subjectId}
      LIMIT 1
    `;
  }

  if (employees.length === 0) {
    employees = await sql`
      SELECT e.*, row_to_json(em.*) AS employer
      FROM employees e
      JOIN employers em ON em.id = e.employer_id
      WHERE LOWER(e.email) = LOWER(${identity.email})
      LIMIT 1
    `;
  }

  // Fallback: auto-provision from company_employees if found
  if (employees.length === 0) {
    const companyEmps = await sql`
      SELECT * FROM company_employees 
      WHERE LOWER(email) = LOWER(${identity.email})
      LIMIT 1
    `;

    if (companyEmps.length > 0) {
      const ce = companyEmps[0];
      const [inserted] = await sql`
        INSERT INTO employees (
          employer_id, name, email, sso_subject_id, nik, withdrawal_limit,
          join_date, bank_name, bank_account_number, bank_account_holder, status, created_at, updated_at
        ) VALUES (
          1,
          ${ce.name},
          ${identity.email},
          ${identity.subjectId},
          ${ce.nik},
          ${Math.round(Number(ce.base_salary || 0))},
          ${ce.created_at ? new Date(ce.created_at).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10)},
          ${ce.bank_name},
          ${ce.bank_account_number},
          ${ce.bank_account_name},
          ${(ce.status || "active").toLowerCase()},
          NOW(),
          NOW()
        )
        ON CONFLICT (employer_id, email) DO UPDATE SET
          sso_subject_id = EXCLUDED.sso_subject_id,
          updated_at = NOW()
        RETURNING *
      `;

      const employers = await sql`SELECT * FROM employers WHERE id = 1 LIMIT 1`;
      employees = [{
        ...inserted,
        employer: employers[0],
      }];
    }
  }

  if (employees.length === 0) {
    throw new SsoException(
      `Email ${identity.email} is not registered on any active employee roster.`,
      "not_on_roster",
      403
    );
  }

  const employee = employees[0];

  if (employee.status !== "active" && employee.status !== "frozen") {
    throw new SsoException("Your account is no longer active.", "employee_inactive", 403);
  }

  // Update employee record
  await sql`
    UPDATE employees
    SET sso_subject_id = ${identity.subjectId},
        last_signed_in_at = NOW(),
        updated_at = NOW()
    WHERE id = ${employee.id}
  `;

  // Issue Sanctum-style access token
  const token = await issueToken(employee.id, deviceName || "kopnutera-mobile");

  // Record audit log
  sql`
    INSERT INTO audit_logs (id, actor, action, entity, entity_id, before, after, ip, created_at)
    VALUES (
      ${crypto.randomUUID()},
      ${employee.email || employee.name || String(employee.id)},
      'employee.signed_in',
      'employees',
      ${String(employee.id)},
      NULL,
      ${JSON.stringify({ device: deviceName, employer_id: employee.employer_id })}::jsonb,
      NULL,
      NOW()
    )
  `.catch(() => {});

  const refreshToken = identity.refreshToken || randomBytes(40).toString("hex");

  return {
    token,
    refresh_token: refreshToken,
    expires_in: 1728000,
    employee: formatEmployee(employee),
  };
}

const googleSchema = z.object({
  access_token: z.string().optional(),
  token: z.string().optional(),
  id_token: z.string().optional(),
  device_name: z.string().optional(),
}).refine((data) => Boolean(data.access_token || data.token || data.id_token), {
  message: "access_token is required.",
  path: ["access_token"],
});

const handleGoogle = async (c: Context, data: z.infer<typeof googleSchema>) => {
  const token = (data.access_token || data.token || data.id_token) as string;
  console.log(`[Mobile Auth /google] Verifying token for device: ${data.device_name || 'unknown'}...`);
  const identity = await sso.verify(token);
  console.log(`[Mobile Auth /google] SSO identity verified (subjectId: ${identity.subjectId || 'unknown'})`);
  const result = await authenticateIdentity(identity, data.device_name);
  console.log(`[Mobile Auth /google] Returning 201 for employeeId: ${result.employee?.id ?? 'unknown'}, token ID: ${result.token?.split('|')[0] ?? 'unknown'}`);
  return c.json(result, 201);
};

authRouter.post("/google", zValidator("json", googleSchema), (c) => handleGoogle(c, c.req.valid("json")));
authRouter.post("/google/", zValidator("json", googleSchema), (c) => handleGoogle(c, c.req.valid("json")));

const otpRequestSchema = z.object({
  email: z.string().email(),
});

const handleOtpRequest = async (c: Context, { email }: z.infer<typeof otpRequestSchema>) => {
  const ip = getClientIp(c);
  const normalizedEmail = email.toLowerCase().trim();

  if (
    !(await checkRateLimit(`mobile-otp-req:ip:${ip}`, 5, 15 * 60 * 1000)) ||
    !(await checkRateLimit(`mobile-otp-req:email:${normalizedEmail}`, 3, 15 * 60 * 1000))
  ) {
    return c.json(
      {
        message: "Too many OTP requests. Please try again later.",
        error_code: "rate_limit_exceeded",
      },
      429
    );
  }

  await sso.requestEmailOtp(email);
  return c.body(null, 204);
};

authRouter.post("/otp/request", zValidator("json", otpRequestSchema), (c) => handleOtpRequest(c, c.req.valid("json")));
authRouter.post("/otp/request/", zValidator("json", otpRequestSchema), (c) => handleOtpRequest(c, c.req.valid("json")));

const otpVerifySchema = z.object({
  email: z.string().email(),
  otp: z.string().min(1),
  device_name: z.string().optional(),
});

const handleOtpVerify = async (c: Context, { email, otp, device_name }: z.infer<typeof otpVerifySchema>) => {
  const ip = getClientIp(c);
  const normalizedEmail = email.toLowerCase().trim();
  const emailVerifyKey = `mobile-otp-verify:email:${normalizedEmail}`;

  if (
    !(await checkRateLimit(`mobile-otp-verify:ip:${ip}`, 10, 15 * 60 * 1000)) ||
    !(await checkRateLimit(emailVerifyKey, 5, 15 * 60 * 1000))
  ) {
    return c.json(
      {
        message: "Too many OTP verification attempts. Please try again later.",
        error_code: "rate_limit_exceeded",
      },
      429
    );
  }

  const identity = await sso.verifyEmailOtp(email, otp);
  await clearRateLimit(emailVerifyKey);
  const result = await authenticateIdentity(identity, device_name);
  return c.json(result, 201);
};

authRouter.post("/otp/verify", zValidator("json", otpVerifySchema), (c) => handleOtpVerify(c, c.req.valid("json")));
authRouter.post("/otp/verify/", zValidator("json", otpVerifySchema), (c) => handleOtpVerify(c, c.req.valid("json")));

const refreshSchema = z.object({
  refresh_token: z.string().min(1),
  device_name: z.string().optional(),
});

const handleRefresh = async (c: Context, { refresh_token, device_name }: z.infer<typeof refreshSchema>) => {
  const identity = await sso.refresh(refresh_token);
  const result = await authenticateIdentity(identity, device_name);
  return c.json(result, 200);
};

authRouter.post("/refresh", zValidator("json", refreshSchema), (c) => handleRefresh(c, c.req.valid("json")));
authRouter.post("/refresh/", zValidator("json", refreshSchema), (c) => handleRefresh(c, c.req.valid("json")));

const handleLogout = async (c: Context<{ Variables: { isReviewMock?: boolean; token?: { id?: number | string } } }>) => {
  if (c.get("isReviewMock")) {
    const authHeader = c.req.header("Authorization") || "";
    const rawToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    mockReviewStore.revokeToken(rawToken);
    return c.json({ message: "Signed out." });
  }
  const token = c.get("token");
  if (token?.id) {
    await sql`
      DELETE FROM personal_access_tokens WHERE id = ${token.id}
    `;
  }
  return c.json({ message: "Signed out." });
};

authRouter.post("/logout", authMiddleware, handleLogout);
authRouter.post("/logout/", authMiddleware, handleLogout);

export default authRouter;
