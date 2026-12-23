import { sign } from "hono/jwt";
import db from "../../db";
import { secretKey } from "../../middleware";

/**
 * Signs an access JWT for tests with the required claims (`typ: 'access'`, and for admin roles
 * `sub` + `ver` backed by an existing `admins` row matching `role` and `token_version`).
 */
export async function signTestToken(
  payload: Record<string, unknown>,
  secret: string = secretKey
): Promise<string> {
  const role = typeof payload.role === "string" ? payload.role : "member";
  const typ = typeof payload.typ === "string" ? payload.typ : "access";
  const finalPayload: Record<string, unknown> = {
    ...payload,
    typ,
  };

  if (role !== "member") {
    const sub =
      typeof payload.sub === "string" && payload.sub.trim()
        ? payload.sub.trim()
        : `test-${role}-default`;
    finalPayload.sub = sub;

    let admin = await db
      .query("SELECT id, role, token_version FROM admins WHERE id = ?")
      .get<{ id: string; role: string; token_version?: number | null }>(sub);

    if (!admin) {
      const candidateEmail =
        typeof payload.email === "string" && payload.email.trim()
          ? payload.email.trim()
          : `${sub}@test.local`;
      const existingByEmail = await db
        .query("SELECT id FROM admins WHERE email = ?")
        .get<{ id: string }>(candidateEmail);
      const safeEmail = existingByEmail
        ? `${sub}-${crypto.randomUUID().slice(0, 8)}@test.local`
        : candidateEmail;

      await db.run(
        `INSERT INTO admins (id, email, password, role, token_version)
         VALUES (?, ?, '', ?, 0)
         ON CONFLICT (id) DO NOTHING`,
        [sub, safeEmail, role]
      );

      admin = await db
        .query("SELECT id, role, token_version FROM admins WHERE id = ?")
        .get<{ id: string; role: string; token_version?: number | null }>(sub);
    }

    finalPayload.ver =
      typeof payload.ver === "number"
        ? payload.ver
        : Number(admin?.token_version ?? 0);
  }

  return sign(finalPayload as Parameters<typeof sign>[0], secret);
}
