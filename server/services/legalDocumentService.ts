import type { Db } from '../db';
import type { LegalDocumentCategory, LegalDocumentRow, LegalDocumentStatus, LegalDocumentSubType } from '../../shared/types';
import { ServiceError } from './errors';

export interface ListLegalDocumentsFilter {
  category?: string;
  status?: string;
  search?: string;
}

export interface CreateLegalDocumentInput {
  category: LegalDocumentCategory;
  subType: LegalDocumentSubType;
  title: string;
  documentNumber?: string | null;
  version?: string | null;
  issuedDate?: string | null;
  expiresAt?: string | null;
  status?: LegalDocumentStatus;
  isMemberVisible?: boolean;
  fileUrl: string;
  fileName: string;
  notes?: string | null;
}

export type UpdateLegalDocumentInput = Partial<CreateLegalDocumentInput>;

const SELECT_COLUMNS = `
  id,
  category,
  sub_type as "subType",
  title,
  document_number as "documentNumber",
  version,
  issued_date::text as "issuedDate",
  expires_at::text as "expiresAt",
  status,
  is_member_visible as "isMemberVisible",
  file_url as "fileUrl",
  file_name as "fileName",
  notes,
  uploaded_by as "uploadedBy",
  created_at as "createdAt",
  updated_at as "updatedAt"
`;

function normalizeRow(row: LegalDocumentRow): LegalDocumentRow {
  return {
    ...row,
    issuedDate: row.issuedDate ? String(row.issuedDate).slice(0, 10) : null,
    expiresAt: row.expiresAt ? String(row.expiresAt).slice(0, 10) : null,
    isMemberVisible: Boolean(row.isMemberVisible),
  };
}

export async function listLegalDocuments(
  database: Db,
  filter: ListLegalDocumentsFilter = {}
): Promise<LegalDocumentRow[]> {
  const conditions: string[] = ['deleted_at IS NULL'];
  const args: unknown[] = [];

  if (filter.category) {
    conditions.push('category = ?');
    args.push(filter.category);
  }
  if (filter.status) {
    conditions.push('status = ?');
    args.push(filter.status);
  }
  if (filter.search) {
    conditions.push('(LOWER(title) LIKE ? OR LOWER(COALESCE(document_number, \'\')) LIKE ? OR LOWER(COALESCE(notes, \'\')) LIKE ?)');
    const pattern = `%${filter.search.toLowerCase()}%`;
    args.push(pattern, pattern, pattern);
  }

  const rows = await database
    .query(
      `SELECT ${SELECT_COLUMNS}
       FROM legal_documents
       WHERE ${conditions.join(' AND ')}
       ORDER BY
         CASE WHEN status = 'Aktif' THEN 0 ELSE 1 END,
         created_at DESC`
    )
    .all<LegalDocumentRow>(...args);

  return rows.map(normalizeRow);
}

export async function listPortalLegalDocuments(
  database: Db,
  category?: string
): Promise<LegalDocumentRow[]> {
  const conditions: string[] = [
    'deleted_at IS NULL',
    "status = 'Aktif'",
    'is_member_visible = TRUE',
  ];
  const args: unknown[] = [];

  if (category) {
    conditions.push('category = ?');
    args.push(category);
  }

  const rows = await database
    .query(
      `SELECT ${SELECT_COLUMNS}
       FROM legal_documents
       WHERE ${conditions.join(' AND ')}
       ORDER BY category ASC, issued_date DESC NULLS LAST, created_at DESC`
    )
    .all<LegalDocumentRow>(...args);

  return rows.map(normalizeRow);
}

export async function isDocumentMemberAccessible(
  database: Db,
  filename: string
): Promise<boolean> {
  const row = await database
    .query(
      `SELECT id
       FROM legal_documents
       WHERE file_url = ?
         AND status = 'Aktif'
         AND is_member_visible = TRUE
         AND deleted_at IS NULL
       LIMIT 1`
    )
    .get<{ id: string }>(`/uploads/documents/${filename}`);
  return Boolean(row?.id);
}

export async function getLegalDocumentById(
  database: Db,
  id: string
): Promise<LegalDocumentRow | null> {
  const row = await database
    .query(`SELECT ${SELECT_COLUMNS} FROM legal_documents WHERE id = ? AND deleted_at IS NULL`)
    .get<LegalDocumentRow>(id);

  return row ? normalizeRow(row) : null;
}

export async function createLegalDocument(
  database: Db,
  input: CreateLegalDocumentInput,
  uploadedBy: string
): Promise<LegalDocumentRow> {
  const id = `doc_${crypto.randomUUID()}`;
  const issuedDate = input.issuedDate?.trim() || null;
  const expiresAt = input.expiresAt?.trim() || null;

  await database.run(
    `INSERT INTO legal_documents (
      id, category, sub_type, title, document_number, version,
      issued_date, expires_at, status, is_member_visible,
      file_url, file_name, notes, uploaded_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    [
      id,
      input.category,
      input.subType,
      input.title.trim(),
      input.documentNumber?.trim() || null,
      input.version?.trim() || null,
      issuedDate,
      expiresAt,
      input.status || 'Aktif',
      Boolean(input.isMemberVisible),
      input.fileUrl.trim(),
      input.fileName.trim(),
      input.notes?.trim() || null,
      uploadedBy,
    ]
  );

  const created = await getLegalDocumentById(database, id);
  if (!created) {
    throw new ServiceError('Gagal menyimpan dokumen legalitas', 500);
  }
  return created;
}

export async function updateLegalDocument(
  database: Db,
  id: string,
  input: UpdateLegalDocumentInput
): Promise<{ before: LegalDocumentRow; after: LegalDocumentRow }> {
  const before = await getLegalDocumentById(database, id);
  if (!before) {
    throw new ServiceError('Dokumen legalitas tidak ditemukan', 404);
  }

  const nextCategory = input.category ?? before.category;
  const nextSubType = input.subType ?? before.subType;
  const nextTitle = input.title !== undefined ? input.title.trim() : before.title;
  const nextNumber =
    input.documentNumber !== undefined ? (input.documentNumber?.trim() || null) : (before.documentNumber ?? null);
  const nextVersion =
    input.version !== undefined ? (input.version?.trim() || null) : (before.version ?? null);
  const nextIssued =
    input.issuedDate !== undefined ? (input.issuedDate?.trim() || null) : (before.issuedDate ?? null);
  const nextExpires =
    input.expiresAt !== undefined ? (input.expiresAt?.trim() || null) : (before.expiresAt ?? null);
  const nextStatus = input.status ?? before.status;
  const nextMemberVisible =
    input.isMemberVisible !== undefined ? Boolean(input.isMemberVisible) : before.isMemberVisible;
  const nextFileUrl = input.fileUrl !== undefined ? input.fileUrl.trim() : before.fileUrl;
  const nextFileName = input.fileName !== undefined ? input.fileName.trim() : before.fileName;
  const nextNotes =
    input.notes !== undefined ? (input.notes?.trim() || null) : (before.notes ?? null);

  await database.run(
    `UPDATE legal_documents
     SET category = ?,
         sub_type = ?,
         title = ?,
         document_number = ?,
         version = ?,
         issued_date = ?,
         expires_at = ?,
         status = ?,
         is_member_visible = ?,
         file_url = ?,
         file_name = ?,
         notes = ?,
         updated_at = NOW()
     WHERE id = ? AND deleted_at IS NULL`,
    [
      nextCategory,
      nextSubType,
      nextTitle,
      nextNumber,
      nextVersion,
      nextIssued,
      nextExpires,
      nextStatus,
      nextMemberVisible,
      nextFileUrl,
      nextFileName,
      nextNotes,
      id,
    ]
  );

  const after = await getLegalDocumentById(database, id);
  if (!after) {
    throw new ServiceError('Dokumen legalitas tidak ditemukan setelah diperbarui', 404);
  }

  return { before, after };
}

export async function deleteLegalDocument(
  database: Db,
  id: string
): Promise<LegalDocumentRow> {
  const before = await getLegalDocumentById(database, id);
  if (!before) {
    throw new ServiceError('Dokumen legalitas tidak ditemukan', 404);
  }

  await database.run(
    `UPDATE legal_documents SET deleted_at = NOW(), updated_at = NOW() WHERE id = ?`,
    [id]
  );

  return before;
}
