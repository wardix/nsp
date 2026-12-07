import { Hono, type Context } from 'hono';
import { getErrorMessage, getErrorStatus } from '../services/errors';
import db from '../db';
import type { JwtPayload } from '../types/auth';
import {
  getEmployeeByEmail,
  getEmployeeById,
  getEmployeeEwaQuota,
  createEwaRequest,
  getEwaRequestsList,
  getEwaFeeTiers,
} from '../services/ewaService';
import {
  ewaRequestCreateSchema,
  savingsWithdrawalCreateSchema,
  savingsDepositCreateSchema,
  savingsDepositUpdateSchema,
  earlySettlementRequestCreateSchema,
} from '../schemas';
import {
  getMemberWithdrawals,
  createSavingsWithdrawalRequest,
} from '../services/savingsWithdrawalService';
import {
  getMemberDeposits,
  createSavingsDepositRequest,
  updateMemberSavingsDeposit,
  cancelMemberSavingsDeposit,
} from '../services/savingsDepositService';
import { listPortalLegalDocuments } from '../services/legalDocumentService';
import {
  notifyEwaRequest,
  notifySavingsWithdrawal,
  notifySavingsDeposit,
  notifyLoanApplication,
  notifyEarlySettlementRequest,
} from '../services/waNotificationService';
import {
  findEmployeeIdByMemberId,
  getMemberPortalProfile,
  getMemberSavingsTransactions,
  getMemberNameAndNik,
  getMemberLoans,
  getMemberLoanSchedule,
  getMemberLoanPayments,
  applyMemberLoan,
  getLoanAttachments,
  addLoanAttachment,
  deleteLoanSupplementalAttachment,
  getMemberIncomeStatement,
  getMemberBalanceSheet,
  getMemberCashflowStatement,
  getMemberShuPortal,
} from '../services/memberPortalService';
import {
  getEarlySettlementQuote,
  createEarlySettlementRequest,
  listMemberEarlySettlementRequests,
} from '../services/loanService';
import { audit, getActor, getClientIp } from '../lib/audit';

const memberSelfService = new Hono();

// Middleware to ensure route is only accessed by a member
memberSelfService.use('/*', async (c, next) => {
  const payload = c.get('jwtPayload') as JwtPayload | undefined;
  if (!payload || payload.role !== 'member') {
    return c.json({ success: false, message: 'Unauthorized, member access only' }, 401);
  }
  return next();
});

// Get member / employee profile and savings summary
memberSelfService.get('/profile', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload & { employeeId?: string };
  const memberId = payload.sub;
  const email = payload.email;

  const profileData = await getMemberPortalProfile(db, memberId, email);

  if (!profileData) {
    return c.json({ success: false, message: 'Data pengguna tidak ditemukan' }, 404);
  }

  return c.json({
    success: true,
    data: profileData,
  });
});

// ---------------------------------------------------------------------------
// EWA (Earned Wage Access) Member Endpoints
// ---------------------------------------------------------------------------

// 1. Get EWA Quota for logged-in employee / member
memberSelfService.get('/ewa/quota', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload & { employeeId?: string };
  const email = payload.email;

  let employee = null;
  if (payload.employeeId) {
    employee = await getEmployeeById(db, payload.employeeId);
  }
  if (!employee && email) {
    employee = await getEmployeeByEmail(db, email);
  }
  if (!employee && payload.sub) {
    const empId = await findEmployeeIdByMemberId(db, payload.sub);
    if (empId) {
      employee = await getEmployeeById(db, empId);
    }
  }

  if (!employee) {
    return c.json({
      success: false,
      message: 'Data karyawan perusahaan tidak ditemukan. Layanan EWA hanya berlaku untuk karyawan perusahaan induk terdaftar.',
    }, 404);
  }

  try {
    const quota = await getEmployeeEwaQuota(db, employee.id);
    const feeTiers = await getEwaFeeTiers(db);
    return c.json({
      success: true,
      data: {
        ...quota,
        employee,
        feeTiers,
      },
    });
  } catch (err: unknown) {
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal memuat kuota EWA') }, 400);
  }
});

// 2. Get Fee Tiers
memberSelfService.get('/ewa/fee-tiers', async (c) => {
  try {
    const tiers = await getEwaFeeTiers(db);
    return c.json({ success: true, data: tiers });
  } catch (err: unknown) {
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal memuat tabel tarif') }, 500);
  }
});

// 3. Get EWA History
memberSelfService.get('/ewa/history', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload & { employeeId?: string };
  const email = payload.email;

  let employee = null;
  if (payload.employeeId) {
    employee = await getEmployeeById(db, payload.employeeId);
  }
  if (!employee && email) {
    employee = await getEmployeeByEmail(db, email);
  }
  if (!employee && payload.sub) {
    const empId = await findEmployeeIdByMemberId(db, payload.sub);
    if (empId) {
      employee = await getEmployeeById(db, empId);
    }
  }

  if (!employee) {
    return c.json({ success: true, data: [] });
  }

  const list = await getEwaRequestsList(db, { employeeId: employee.id, limit: 50 });
  return c.json({ success: true, data: list.data });
});

// 4. Submit EWA Request
memberSelfService.post('/ewa/request', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload & { employeeId?: string };
  const email = payload.email;

  let employee = null;
  if (payload.employeeId) {
    employee = await getEmployeeById(db, payload.employeeId);
  }
  if (!employee && email) {
    employee = await getEmployeeByEmail(db, email);
  }
  if (!employee && payload.sub) {
    const empId = await findEmployeeIdByMemberId(db, payload.sub);
    if (empId) {
      employee = await getEmployeeById(db, empId);
    }
  }

  if (!employee) {
    return c.json({
      success: false,
      message: 'Data karyawan perusahaan tidak ditemukan. Layanan EWA hanya berlaku untuk karyawan perusahaan induk terdaftar.',
    }, 404);
  }

  const body = await c.req.json();
  const parsed = ewaRequestCreateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ success: false, errors: parsed.error.format() }, 400);
  }

  try {
    const result = await createEwaRequest(db, employee.id, parsed.data);

    notifyEwaRequest({
      memberName: employee.name,
      memberCode: employee.nip || undefined,
      amount: result.amountRequested,
      db,
    });

    return c.json({
      success: true,
      message: 'Pengajuan penarikan EWA berhasil dikirim! Menunggu proses pencairan oleh bagian kasir/keuangan.',
      data: result,
    }, 201);
  } catch (err: unknown) {
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal mengajukan EWA') }, 400);
  }
});

// Get savings mutations
memberSelfService.get('/savings/transactions', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;

  const transactions = await getMemberSavingsTransactions(db, memberId);
  return c.json({ success: true, data: transactions });
});

// Get voluntary savings withdrawal requests history for logged-in member
memberSelfService.get('/savings/withdrawals', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;

  const withdrawals = await getMemberWithdrawals(db, memberId);
  return c.json({ success: true, data: withdrawals });
});

// Submit a new voluntary savings withdrawal request
memberSelfService.post('/savings/withdraw', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;

  const body = await c.req.json().catch(() => ({}));
  const parsed = savingsWithdrawalCreateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ success: false, errors: parsed.error.format() }, 400);
  }

  try {
    const result = await createSavingsWithdrawalRequest(db, memberId, parsed.data);

    const member = await getMemberNameAndNik(db, memberId);
    await notifySavingsWithdrawal({
      memberName: member?.name || 'Anggota',
      memberCode: member?.nik || undefined,
      amount: parsed.data.amount,
      db,
    });

    return c.json({
      success: true,
      message: 'Permohonan penarikan simpanan sukarela berhasil dikirim! Menunggu persetujuan pengurus/bendahara.',
      data: result,
    }, 201);
  } catch (err: unknown) {
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal mengajukan penarikan simpanan sukarela') }, 400);
  }
});

// Get member-visible governance documents (AD/ART, SOP, etc.)
memberSelfService.get('/documents', async (c) => {
  const category = c.req.query('category')?.trim() || undefined;
  const docs = await listPortalLegalDocuments(db, category);
  return c.json({ success: true, data: docs });
});

// Get savings deposit confirmations history for logged-in member
memberSelfService.get('/savings/deposits', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;

  const deposits = await getMemberDeposits(db, memberId);
  return c.json({ success: true, data: deposits });
});

// Submit a new savings deposit confirmation (transfer to coop Bank Mandiri account)
memberSelfService.post('/savings/deposit', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;

  const body = await c.req.json().catch(() => ({}));
  const parsed = savingsDepositCreateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ success: false, errors: parsed.error.format() }, 400);
  }

  try {
    const result = await createSavingsDepositRequest(db, memberId, parsed.data);

    const member = await getMemberNameAndNik(db, memberId);
    notifySavingsDeposit({
      memberName: member?.name || 'Anggota',
      amount: parsed.data.amount,
      db,
    });

    return c.json({
      success: true,
      message: 'Konfirmasi setoran simpanan berhasil dikirim! Menunggu verifikasi bendahara/pengurus.',
      data: result,
    }, 201);
  } catch (err: unknown) {
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal mengirim konfirmasi setoran simpanan') }, 400);
  }
});

// Update a pending savings deposit confirmation (only while status is 'Menunggu')
memberSelfService.patch('/savings/deposits/:id', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const id = c.req.param('id');

  const body = await c.req.json().catch(() => ({}));
  const parsed = savingsDepositUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ success: false, errors: parsed.error.format() }, 400);
  }

  try {
    const result = await updateMemberSavingsDeposit(db, id, memberId, parsed.data);
    return c.json({
      success: true,
      message: 'Konfirmasi setoran simpanan berhasil diperbarui.',
      data: result,
    });
  } catch (err: unknown) {
    return c.json(
      { success: false, message: getErrorMessage(err, 'Gagal memperbarui konfirmasi setoran simpanan') },
      getErrorStatus(err, 400)
    );
  }
});

// Cancel a pending savings deposit confirmation (sets status to 'Dibatalkan')
memberSelfService.post('/savings/deposits/:id/cancel', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const id = c.req.param('id');

  try {
    const result = await cancelMemberSavingsDeposit(db, id, memberId);
    return c.json({
      success: true,
      message: 'Konfirmasi setoran simpanan berhasil dibatalkan.',
      data: result,
    });
  } catch (err: unknown) {
    return c.json(
      { success: false, message: getErrorMessage(err, 'Gagal membatalkan konfirmasi setoran simpanan') },
      getErrorStatus(err, 400)
    );
  }
});

// Get member loans
memberSelfService.get('/loans', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;

  const loans = await getMemberLoans(db, memberId);
  return c.json({ success: true, data: loans });
});

// Get loan schedule for a specific loan
memberSelfService.get('/loans/:loanId/schedule', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const loanId = c.req.param('loanId');

  const schedule = await getMemberLoanSchedule(db, loanId, memberId);
  if (!schedule) {
    return c.json({ success: false, message: 'Loan not found or unauthorized' }, 404);
  }

  return c.json({ success: true, data: schedule });
});

// Get payment history for a specific loan
memberSelfService.get('/loans/:loanId/payments', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const loanId = c.req.param('loanId');

  const payments = await getMemberLoanPayments(db, loanId, memberId);
  if (!payments) {
    return c.json({ success: false, message: 'Loan not found or unauthorized' }, 404);
  }

  return c.json({ success: true, data: payments });
});

// Get early settlement quote simulation for member's loan (#343)
memberSelfService.get('/loans/:loanId/early-settlement-quote', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const loanId = c.req.param('loanId');
  const dateQuery = c.req.query('date');

  const loan = await db
    .query('SELECT id, memberId FROM loans WHERE id = ? AND deletedAt IS NULL')
    .get<{ id: string; memberId: string }>(loanId);

  if (!loan || loan.memberId !== memberId) {
    return c.json({ success: false, message: 'Pinjaman tidak ditemukan atau tidak memiliki akses' }, 404);
  }

  const quote = await getEarlySettlementQuote(db, loanId, dateQuery);
  return c.json({ success: true, data: quote });
});

// Get member's early settlement requests history (#345)
memberSelfService.get('/loans/early-settlement-requests', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const loanId = c.req.query('loanId');

  const requests = await listMemberEarlySettlementRequests(db, memberId, loanId);
  return c.json({ success: true, data: requests });
});

// Submit early settlement request with payment proof (#345)
memberSelfService.post('/loans/:loanId/early-settlement-request', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const loanId = c.req.param('loanId');

  const body = await c.req.json().catch(() => ({}));
  const parsed = earlySettlementRequestCreateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ success: false, errors: parsed.error.format() }, 400);
  }

  try {
    const created = await createEarlySettlementRequest(db, memberId, loanId, parsed.data);

    const member = await getMemberNameAndNik(db, memberId);
    notifyEarlySettlementRequest({
      memberName: member?.name || 'Anggota',
      quotedAmount: created?.quotedAmount || 0,
      waivedInterestAmount: created?.waivedInterestAmount || 0,
      transferDate: created?.transferDate || parsed.data.transferDate,
      db,
    });

    return c.json(
      {
        success: true,
        message: 'Pengajuan pelunasan dipercepat berhasil dikirim! Menunggu verifikasi bendahara.',
        data: created,
      },
      201
    );
  } catch (err: unknown) {
    const status = getErrorStatus(err, 400);
    return c.json(
      { success: false, message: getErrorMessage(err, 'Gagal mengajukan pelunasan dipercepat') },
      status
    );
  }
});

// Submit new loan application by member (accessible via /loans/apply and /loans)
const handleLoanApplication = async (c: Context) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;

  const body = await c.req.json();
  const amount = Number(body.amount);
  const tenor = Number(body.tenor);
  const purpose = String(body.purpose || '').trim();
  const attachmentUrl = body.attachmentUrl ? String(body.attachmentUrl).trim() : null;
  const attachmentName = body.attachmentName ? String(body.attachmentName).trim() : null;
  const attachments = Array.isArray(body.attachments) ? body.attachments : undefined;

  if (!amount || isNaN(amount) || amount <= 0) {
    return c.json({ success: false, message: 'Nominal pinjaman harus lebih dari 0' }, 400);
  }
  if (!tenor || isNaN(tenor) || tenor <= 0 || !Number.isInteger(tenor)) {
    return c.json({ success: false, message: 'Tenor pinjaman harus berupa angka bulan yang valid (> 0)' }, 400);
  }
  if (!purpose) {
    return c.json({ success: false, message: 'Keperluan pinjaman wajib diisi' }, 400);
  }
  if ((!attachments || attachments.length === 0) && !attachmentUrl) {
    return c.json({ success: false, message: 'Lampiran dokumen pendukung wajib diunggah' }, 400);
  }

  try {
    const result = await applyMemberLoan(db, memberId, {
      amount,
      tenor,
      purpose,
      attachmentUrl,
      attachmentName,
      attachments,
    });

    notifyLoanApplication({
      memberName: result.memberName,
      amount,
      tenorMonths: tenor,
      db,
    });

    return c.json({
      success: true,
      message: 'Pengajuan pinjaman berhasil dikirim dan sedang menunggu persetujuan pengurus.',
      data: {
        id: result.id,
        amount,
        tenor,
        purpose,
        status: 'Menunggu',
        createdAt: result.createdAt,
        attachmentUrl: result.attachmentUrl,
        attachmentName: result.attachmentName,
        attachments: result.attachments,
      },
    });
  } catch (err: unknown) {
    const status = getErrorStatus(err, 400);
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal mengajukan pinjaman') }, status);
  }
};

memberSelfService.post('/loans/apply', handleLoanApplication);
memberSelfService.post('/loans', handleLoanApplication);

// List attachments for a member's loan
memberSelfService.get('/loans/:id/attachments', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const loanId = c.req.param('id');

  const loan = await db
    .query('SELECT id, memberId FROM loans WHERE id = ? AND deletedAt IS NULL')
    .get<{ id: string; memberId: string }>(loanId);

  if (!loan) {
    return c.json({ success: false, message: 'Pinjaman tidak ditemukan' }, 404);
  }

  if (loan.memberId !== memberId) {
    return c.json({ success: false, message: 'Akses ditolak: Pinjaman bukan milik Anda' }, 403);
  }

  const attachments = await getLoanAttachments(db, loanId);
  return c.json({ success: true, data: attachments });
});

// Upload supplemental document to an existing pending loan
memberSelfService.post('/loans/:id/attachments', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const loanId = c.req.param('id');

  const body = await c.req.json().catch(() => ({}));
  const url = String(body.url || '').trim();
  const name = String(body.name || '').trim();
  const size = body.size != null ? Number(body.size) : null;

  if (!url || !name) {
    return c.json({ success: false, message: 'File URL dan nama dokumen wajib diisi' }, 400);
  }

  try {
    const attachment = await addLoanAttachment(db, loanId, memberId, {
      url,
      name,
      size,
    });

    await audit(db, {
      actor: getActor(c) || memberId,
      action: 'add_loan_attachment',
      entity: 'loan_attachments',
      entityId: attachment.id,
      after: {
        loanId,
        fileName: attachment.fileName,
        fileUrl: attachment.fileUrl,
        isSupplemental: true,
      },
      ip: getClientIp(c),
    });

    return c.json(
      {
        success: true,
        message: 'Dokumen susulan berhasil ditambahkan ke pengajuan pinjaman.',
        data: attachment,
      },
      201
    );
  } catch (err: unknown) {
    const status = getErrorStatus(err, 400);
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal menambahkan dokumen susulan') }, status);
  }
});

// Delete supplemental document from an existing pending loan
memberSelfService.delete('/loans/:id/attachments/:attachmentId', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload;
  const memberId = payload.sub;
  const loanId = c.req.param('id');
  const attachmentId = c.req.param('attachmentId');

  try {
    const result = await deleteLoanSupplementalAttachment(db, loanId, attachmentId, memberId);

    await audit(db, {
      actor: getActor(c) || memberId,
      action: 'delete_loan_attachment',
      entity: 'loan_attachments',
      entityId: attachmentId,
      before: {
        loanId,
        fileName: result.fileName,
        fileUrl: result.fileUrl,
      },
      ip: getClientIp(c),
    });

    return c.json({
      success: true,
      message: 'Dokumen susulan berhasil dihapus.',
    });
  } catch (err: unknown) {
    const status = getErrorStatus(err, 400);
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal menghapus dokumen susulan') }, status);
  }
});

// Financial Report: Income Statement for Members
memberSelfService.get('/reports/income-statement', async (c) => {
  const data = await getMemberIncomeStatement(db);
  return c.json({ success: true, data });
});

// Financial Report: Balance Sheet for Members
memberSelfService.get('/reports/balance-sheet', async (c) => {
  const data = await getMemberBalanceSheet(db);
  return c.json({ success: true, data });
});

// Financial Report: Cash Flow Statement for Members
memberSelfService.get('/reports/cashflow-statement', async (c) => {
  const data = await getMemberCashflowStatement(db);
  return c.json({ success: true, data });
});

// ---------------------------------------------------------------------------
// Member SHU & Year-End Projections Endpoint
// ---------------------------------------------------------------------------
memberSelfService.get('/shu', async (c) => {
  const payload = c.get('jwtPayload') as JwtPayload & { employeeId?: string };
  const memberId = payload.sub;
  const year = c.req.query('year');

  try {
    const data = await getMemberShuPortal(db, memberId, year);
    return c.json({
      success: true,
      data,
    });
  } catch (err: unknown) {
    const status = getErrorStatus(err, 500);
    return c.json({ success: false, message: getErrorMessage(err, 'Gagal menghitung SHU') }, status);
  }
});

export default memberSelfService;
