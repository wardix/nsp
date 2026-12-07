import { Hono } from 'hono';
import db from '../db';
import { requirePermission } from '../middleware';
import { agreementCreateSchema, agreementUpdateSchema } from '../schemas';
import {
  listAgreements,
  getAgreementById,
  createAgreement,
  updateAgreement,
  deleteAgreement,
} from '../services/agreementService';
import { audit, getActor, getClientIp } from '../lib/audit';
import { requireRouteParam } from '../lib/serviceResponse';
import { getErrorMessage, getErrorStatus } from '../services/errors';

const agreements = new Hono();

agreements.get('/', requirePermission('read:documents'), async (c) => {
  const agreementType = c.req.query('agreementType')?.trim() || undefined;
  const status = c.req.query('status')?.trim() || undefined;
  const search = c.req.query('search')?.trim() || undefined;

  const data = await listAgreements(db, { agreementType, status, search });
  return c.json({ success: true, data });
});

agreements.get('/:id', requirePermission('read:documents'), async (c) => {
  const id = requireRouteParam(c, 'id');
  const item = await getAgreementById(db, id);
  if (!item) {
    return c.json({ success: false, message: 'Surat perjanjian tidak ditemukan' }, 404);
  }
  return c.json({ success: true, data: item });
});

agreements.post('/', requirePermission('manage:documents'), async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const parsed = agreementCreateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ success: false, errors: parsed.error.format() }, 400);
  }

  const actor = getActor(c) || 'admin';
  try {
    const created = await createAgreement(db, parsed.data, actor);

    await audit(db, {
      actor,
      action: 'create_agreement',
      entity: 'agreements',
      entityId: created.id,
      after: {
        agreementType: created.agreementType,
        title: created.title,
        partyName: created.partyName,
        letterNumber: created.letterNumber,
        status: created.status,
      },
      ip: getClientIp(c),
    });

    return c.json(
      {
        success: true,
        message: 'Surat perjanjian berhasil dibuat dan nomor surat tercatat di Buku Agenda Surat',
        data: created,
      },
      201
    );
  } catch (err: unknown) {
    return c.json(
      { success: false, message: getErrorMessage(err, 'Gagal membuat surat perjanjian') },
      getErrorStatus(err, 400)
    );
  }
});

agreements.put('/:id', requirePermission('manage:documents'), async (c) => {
  const id = requireRouteParam(c, 'id');
  const body = await c.req.json().catch(() => ({}));
  const parsed = agreementUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ success: false, errors: parsed.error.format() }, 400);
  }

  const actor = getActor(c) || 'admin';
  try {
    const { before, after } = await updateAgreement(db, id, parsed.data);

    await audit(db, {
      actor,
      action: 'update_agreement',
      entity: 'agreements',
      entityId: id,
      before: {
        title: before.title,
        status: before.status,
        endDate: before.endDate,
      },
      after: {
        title: after.title,
        status: after.status,
        endDate: after.endDate,
      },
      ip: getClientIp(c),
    });

    return c.json({
      success: true,
      message: 'Surat perjanjian berhasil diperbarui',
      data: after,
    });
  } catch (err: unknown) {
    return c.json(
      { success: false, message: getErrorMessage(err, 'Gagal memperbarui surat perjanjian') },
      getErrorStatus(err, 400)
    );
  }
});

agreements.delete('/:id', requirePermission('manage:documents'), async (c) => {
  const id = requireRouteParam(c, 'id');
  const actor = getActor(c) || 'admin';
  try {
    const before = await deleteAgreement(db, id);

    await audit(db, {
      actor,
      action: 'delete_agreement',
      entity: 'agreements',
      entityId: id,
      before: {
        title: before.title,
        letterNumber: before.letterNumber,
      },
      ip: getClientIp(c),
    });

    return c.json({
      success: true,
      message: 'Surat perjanjian berhasil dihapus',
    });
  } catch (err: unknown) {
    return c.json(
      { success: false, message: getErrorMessage(err, 'Gagal menghapus surat perjanjian') },
      getErrorStatus(err, 400)
    );
  }
});

export default agreements;
