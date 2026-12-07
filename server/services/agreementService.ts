import type { Db } from '../db';
import type { AgreementRow, AgreementStatus, AgreementType } from '../../shared/types';
import { ServiceError } from './errors';
import { createOfficialLetter } from './letterService';

export interface ListAgreementsFilter {
  agreementType?: string;
  status?: string;
  search?: string;
}

export interface CreateAgreementInput {
  agreementType: AgreementType;
  title: string;
  partyName: string;
  startDate: string;
  endDate?: string | null;
  amount?: number | null;
  status?: AgreementStatus;
  signedFileUrl?: string | null;
  signedFileName?: string | null;
  notes?: string | null;
}

export type UpdateAgreementInput = Partial<CreateAgreementInput>;

const SELECT_COLUMNS = `
  id,
  agreement_type as "agreementType",
  title,
  party_name as "partyName",
  letter_id::text as "letterId",
  letter_number as "letterNumber",
  start_date::text as "startDate",
  end_date::text as "endDate",
  amount::double precision as amount,
  status,
  signed_file_url as "signedFileUrl",
  signed_file_name as "signedFileName",
  notes,
  created_by as "createdBy",
  created_at as "createdAt",
  updated_at as "updatedAt"
`;

function normalizeRow(row: AgreementRow): AgreementRow {
  return {
    ...row,
    startDate: row.startDate ? String(row.startDate).slice(0, 10) : '',
    endDate: row.endDate ? String(row.endDate).slice(0, 10) : null,
    amount: row.amount !== null && row.amount !== undefined ? Number(row.amount) : null,
  };
}

export async function listAgreements(
  database: Db,
  filter: ListAgreementsFilter = {}
): Promise<AgreementRow[]> {
  const conditions: string[] = ['deleted_at IS NULL'];
  const args: unknown[] = [];

  if (filter.agreementType) {
    conditions.push('agreement_type = ?');
    args.push(filter.agreementType);
  }
  if (filter.status) {
    conditions.push('status = ?');
    args.push(filter.status);
  }
  if (filter.search) {
    conditions.push(
      "(LOWER(title) LIKE ? OR LOWER(party_name) LIKE ? OR LOWER(COALESCE(letter_number, '')) LIKE ?)"
    );
    const pattern = `%${filter.search.toLowerCase()}%`;
    args.push(pattern, pattern, pattern);
  }

  const rows = await database
    .query(
      `SELECT ${SELECT_COLUMNS}
       FROM agreements
       WHERE ${conditions.join(' AND ')}
       ORDER BY
         CASE WHEN status = 'Aktif' THEN 0 WHEN status = 'Draft' THEN 1 ELSE 2 END,
         start_date DESC,
         created_at DESC`
    )
    .all<AgreementRow>(...args);

  return rows.map(normalizeRow);
}

export async function getAgreementById(
  database: Db,
  id: string
): Promise<AgreementRow | null> {
  const row = await database
    .query(`SELECT ${SELECT_COLUMNS} FROM agreements WHERE id = ? AND deleted_at IS NULL`)
    .get<AgreementRow>(id);
  return row ? normalizeRow(row) : null;
}

export async function createAgreement(
  database: Db,
  input: CreateAgreementInput,
  actor: string
): Promise<AgreementRow> {
  return await database.transaction(async () => {
    // Automatically register an official letter number in Buku Agenda Surat (official_letters)
    const letter = await createOfficialLetter(
      database,
      {
        category: input.agreementType,
        letterDate: input.startDate,
        partyName: input.partyName.trim(),
        subject: input.title.trim(),
        description: input.notes?.trim() || undefined,
        amount: input.amount ?? undefined,
        attachmentUrl: input.signedFileUrl?.trim() || undefined,
        attachmentName: input.signedFileName?.trim() || undefined,
      },
      { id: actor, name: actor }
    );

    const id = `agr_${crypto.randomUUID()}`;
    const endDate = input.endDate?.trim() || null;

    await database.run(
      `INSERT INTO agreements (
        id, agreement_type, title, party_name, letter_id, letter_number,
        start_date, end_date, amount, status, signed_file_url, signed_file_name,
        notes, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [
        id,
        input.agreementType,
        input.title.trim(),
        input.partyName.trim(),
        letter.id,
        letter.letterNumber,
        input.startDate.slice(0, 10),
        endDate,
        input.amount ?? null,
        input.status || 'Aktif',
        input.signedFileUrl?.trim() || null,
        input.signedFileName?.trim() || null,
        input.notes?.trim() || null,
        actor,
      ]
    );

    const created = await getAgreementById(database, id);
    if (!created) {
      throw new ServiceError('Gagal menyimpan surat perjanjian', 500);
    }
    return created;
  })();
}

export async function updateAgreement(
  database: Db,
  id: string,
  input: UpdateAgreementInput
): Promise<{ before: AgreementRow; after: AgreementRow }> {
  const before = await getAgreementById(database, id);
  if (!before) {
    throw new ServiceError('Surat perjanjian tidak ditemukan', 404);
  }

  const nextType = input.agreementType ?? before.agreementType;
  const nextTitle = input.title !== undefined ? input.title.trim() : before.title;
  const nextParty = input.partyName !== undefined ? input.partyName.trim() : before.partyName;
  const nextStart = input.startDate !== undefined ? input.startDate.slice(0, 10) : before.startDate;
  const nextEnd =
    input.endDate !== undefined ? (input.endDate?.trim() || null) : (before.endDate ?? null);
  const nextAmount = input.amount !== undefined ? (input.amount ?? null) : (before.amount ?? null);
  const nextStatus = input.status ?? before.status;
  const nextFileUrl =
    input.signedFileUrl !== undefined
      ? (input.signedFileUrl?.trim() || null)
      : (before.signedFileUrl ?? null);
  const nextFileName =
    input.signedFileName !== undefined
      ? (input.signedFileName?.trim() || null)
      : (before.signedFileName ?? null);
  const nextNotes =
    input.notes !== undefined ? (input.notes?.trim() || null) : (before.notes ?? null);

  await database.run(
    `UPDATE agreements
     SET agreement_type = ?,
         title = ?,
         party_name = ?,
         start_date = ?,
         end_date = ?,
         amount = ?,
         status = ?,
         signed_file_url = ?,
         signed_file_name = ?,
         notes = ?,
         updated_at = NOW()
     WHERE id = ? AND deleted_at IS NULL`,
    [
      nextType,
      nextTitle,
      nextParty,
      nextStart,
      nextEnd,
      nextAmount,
      nextStatus,
      nextFileUrl,
      nextFileName,
      nextNotes,
      id,
    ]
  );

  const after = await getAgreementById(database, id);
  if (!after) {
    throw new ServiceError('Surat perjanjian tidak ditemukan setelah diperbarui', 404);
  }
  return { before, after };
}

export async function deleteAgreement(database: Db, id: string): Promise<AgreementRow> {
  const before = await getAgreementById(database, id);
  if (!before) {
    throw new ServiceError('Surat perjanjian tidak ditemukan', 404);
  }

  await database.run(
    `UPDATE agreements SET deleted_at = NOW(), updated_at = NOW() WHERE id = ?`,
    [id]
  );

  return before;
}
