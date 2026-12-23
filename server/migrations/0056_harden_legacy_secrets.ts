import type { Migration } from "./types";
import { hashRecoveryCode } from "../lib/totp";

const RECOVERY_HASH_PREFIX = "sha256:";
const REDACTED_VALUE = "[REDACTED]";

function parseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) {
    return { ...(raw as Record<string, unknown>) };
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { ...(parsed as Record<string, unknown>) };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function redactWaWebhookToken(obj: Record<string, unknown> | null): {
  changed: boolean;
  value: Record<string, unknown> | null;
} {
  if (!obj) return { changed: false, value: null };
  let changed = false;
  for (const key of Object.keys(obj)) {
    if (key === "waWebhookToken") {
      const current = obj[key];
      if (current !== REDACTED_VALUE && current !== "***REDACTED***" && current !== null && current !== undefined && current !== "") {
        obj[key] = REDACTED_VALUE;
        changed = true;
      }
    } else if (obj[key] && typeof obj[key] === "object" && !Array.isArray(obj[key])) {
      const nested = redactWaWebhookToken({ ...(obj[key] as Record<string, unknown>) });
      if (nested.changed) {
        obj[key] = nested.value;
        changed = true;
      }
    }
  }
  return { changed, value: obj };
}

/**
 * Migration 0056: Harden legacy secrets at rest.
 * - Hashes any legacy plaintext 2FA recovery codes in admins.recovery_codes with SHA-256.
 * - Scrubs legacy plaintext waWebhookToken values from audit_logs.before / audit_logs.after.
 */
export function createHardenLegacySecretsMigration(db: {
  run: (q: string, args?: unknown[]) => Promise<void>;
  query: (q: string) => {
    all: (...args: unknown[]) => Promise<unknown[]>;
  };
}): Migration {
  return {
    name: "0056_harden_legacy_secrets",
    async up() {
      // 1. Hash legacy plaintext 2FA recovery codes in admins.recovery_codes
      const adminsWithCodes = (await db
        .query("SELECT id, recovery_codes FROM admins WHERE recovery_codes IS NOT NULL AND TRIM(recovery_codes) <> ''")
        .all()) as Array<{ id: string; recovery_codes: string }>;

      for (const admin of adminsWithCodes) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(admin.recovery_codes);
        } catch {
          continue;
        }
        if (!Array.isArray(parsed)) continue;

        let needsUpdate = false;
        const nextCodes = parsed
          .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
          .map((entry) => {
            if (entry.startsWith(RECOVERY_HASH_PREFIX)) {
              return entry;
            }
            needsUpdate = true;
            return hashRecoveryCode(entry);
          });

        if (needsUpdate) {
          await db.run("UPDATE admins SET recovery_codes = ? WHERE id = ?", [
            JSON.stringify(nextCodes),
            admin.id,
          ]);
        }
      }

      // 2. Scrub legacy plaintext waWebhookToken values from audit_logs
      const auditRows = (await db
        .query(
          "SELECT id, before, after FROM audit_logs WHERE CAST(before AS TEXT) LIKE '%waWebhookToken%' OR CAST(after AS TEXT) LIKE '%waWebhookToken%'"
        )
        .all()) as Array<{ id: string; before: unknown; after: unknown }>;

      for (const row of auditRows) {
        const beforeObj = parseJsonObject(row.before);
        const afterObj = parseJsonObject(row.after);
        const cleanedBefore = redactWaWebhookToken(beforeObj);
        const cleanedAfter = redactWaWebhookToken(afterObj);

        if (cleanedBefore.changed || cleanedAfter.changed) {
          await db.run("UPDATE audit_logs SET before = ?, after = ? WHERE id = ?", [
            cleanedBefore.value ? JSON.stringify(cleanedBefore.value) : null,
            cleanedAfter.value ? JSON.stringify(cleanedAfter.value) : null,
            row.id,
          ]);
        }
      }
    },
  };
}
