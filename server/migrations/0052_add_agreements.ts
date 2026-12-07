import type { Migration } from "./types";

/**
 * Migration 0052: Add agreements table for Surat Perjanjian & contract tracking (#404).
 * Links each agreement to official_letters to guarantee atomic, non-duplicated letter numbering.
 */
export function createAddAgreementsMigration(db: {
  run: (q: string, args?: unknown[]) => Promise<void>;
}): Migration {
  return {
    name: "0052_add_agreements",
    async up() {
      await db.run(`
        CREATE TABLE IF NOT EXISTS agreements (
          id TEXT PRIMARY KEY,
          agreement_type VARCHAR(40) NOT NULL,
          title TEXT NOT NULL,
          party_name TEXT NOT NULL,
          letter_id UUID REFERENCES official_letters(id) ON DELETE SET NULL,
          letter_number VARCHAR(120),
          start_date DATE NOT NULL,
          end_date DATE,
          amount BIGINT,
          status VARCHAR(20) NOT NULL DEFAULT 'Aktif',
          signed_file_url TEXT,
          signed_file_name TEXT,
          notes TEXT,
          created_by TEXT,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMP WITH TIME ZONE
        )
      `);

      await db.run(`CREATE INDEX IF NOT EXISTS idx_agreements_type ON agreements(agreement_type)`);
      await db.run(`CREATE INDEX IF NOT EXISTS idx_agreements_status ON agreements(status)`);
      await db.run(`CREATE INDEX IF NOT EXISTS idx_agreements_end_date ON agreements(end_date)`);
    },
  };
}
