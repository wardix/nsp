import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { existsSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';
import { validateFileBufferWithExtension } from '../lib/fileValidation';
import { requirePermission } from '../middleware';

const upload = new Hono();

const LOANS_DIR = join(process.cwd(), 'uploads', 'loans');
if (!existsSync(LOANS_DIR)) {
  mkdirSync(LOANS_DIR, { recursive: true });
}

const SAVINGS_DIR = join(process.cwd(), 'uploads', 'savings');
if (!existsSync(SAVINGS_DIR)) {
  mkdirSync(SAVINGS_DIR, { recursive: true });
}

const DOCUMENTS_DIR = join(process.cwd(), 'uploads', 'documents');
if (!existsSync(DOCUMENTS_DIR)) {
  mkdirSync(DOCUMENTS_DIR, { recursive: true });
}

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.webp', '.heic']);
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_UPLOAD_BODY_SIZE = MAX_FILE_SIZE + 256 * 1024; // 10 MB + multipart boundary overhead

// Reject oversized upload payloads before parseBody() reads them into memory
upload.use(
  '/*',
  bodyLimit({
    maxSize: MAX_UPLOAD_BODY_SIZE,
    onError: (c) =>
      c.json({ success: false, message: 'Ukuran file maksimal adalah 10 MB' }, 413),
  })
);

upload.post('/loan-attachment', async (c) => {
  try {
    const body = await c.req.parseBody();
    const file = body['file'];

    if (!file || !(file instanceof File)) {
      return c.json({ success: false, message: 'File lampiran tidak ditemukan' }, 400);
    }

    if (file.size > MAX_FILE_SIZE) {
      return c.json({ success: false, message: 'Ukuran file maksimal adalah 10 MB' }, 400);
    }

    const rawExt = extname(file.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(rawExt)) {
      return c.json({
        success: false,
        message: 'Format file tidak didukung. Hanya file PDF, JPG, PNG, dan WebP yang diizinkan.'
      }, 400);
    }

    const buffer = await file.arrayBuffer();
    const validation = validateFileBufferWithExtension(buffer, rawExt);
    if (!validation.valid) {
      return c.json({
        success: false,
        message: validation.error || 'Format file tidak sesuai dengan konten biner dokumen.'
      }, 400);
    }

    const jwtPayload = c.get('jwtPayload') as Record<string, unknown> | undefined;
    const ownerId = (jwtPayload?.sub || jwtPayload?.memberId || 'anonymous') as string;
    const safeOwnerId = ownerId.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueName = `${Date.now()}_${safeOwnerId}_${crypto.randomUUID().slice(0, 8)}_${safeName}`;
    const targetPath = join(LOANS_DIR, uniqueName);

    await Bun.write(targetPath, buffer);

    const fileUrl = `/uploads/loans/${uniqueName}`;

    return c.json({
      success: true,
      data: {
        url: fileUrl,
        name: file.name,
        size: file.size,
        type: validation.detectedMime || file.type,
      },
    });
  } catch (err) {
    console.error('Error handling upload:', err);
    return c.json({
      success: false,
      message: err instanceof Error ? err.message : 'Gagal mengunggah file lampiran'
    }, 500);
  }
});

upload.post('/savings-proof', async (c) => {
  try {
    const body = await c.req.parseBody();
    const file = body['file'];

    if (!file || !(file instanceof File)) {
      return c.json({ success: false, message: 'File bukti transfer tidak ditemukan' }, 400);
    }

    if (file.size > MAX_FILE_SIZE) {
      return c.json({ success: false, message: 'Ukuran file maksimal adalah 10 MB' }, 400);
    }

    const rawExt = extname(file.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(rawExt)) {
      return c.json({
        success: false,
        message: 'Format file tidak didukung. Hanya file PDF, JPG, PNG, dan WebP yang diizinkan.'
      }, 400);
    }

    const buffer = await file.arrayBuffer();
    const validation = validateFileBufferWithExtension(buffer, rawExt);
    if (!validation.valid) {
      return c.json({
        success: false,
        message: validation.error || 'Format file tidak sesuai dengan konten biner dokumen.'
      }, 400);
    }

    const jwtPayload = c.get('jwtPayload') as Record<string, unknown> | undefined;
    const ownerId = (jwtPayload?.sub || jwtPayload?.memberId || 'anonymous') as string;
    const safeOwnerId = ownerId.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueName = `${Date.now()}_${safeOwnerId}_${crypto.randomUUID().slice(0, 8)}_${safeName}`;
    const targetPath = join(SAVINGS_DIR, uniqueName);

    await Bun.write(targetPath, buffer);

    const fileUrl = `/uploads/savings/${uniqueName}`;

    return c.json({
      success: true,
      data: {
        url: fileUrl,
        name: file.name,
        size: file.size,
        type: validation.detectedMime || file.type,
      },
    });
  } catch (err) {
    console.error('Error handling savings proof upload:', err);
    return c.json({
      success: false,
      message: err instanceof Error ? err.message : 'Gagal mengunggah bukti transfer'
    }, 500);
  }
});

upload.post('/legal-document', requirePermission('manage:documents'), async (c) => {
  try {
    const body = await c.req.parseBody();
    const file = body['file'];

    if (!file || !(file instanceof File)) {
      return c.json({ success: false, message: 'File dokumen tidak ditemukan' }, 400);
    }

    if (file.size > MAX_FILE_SIZE) {
      return c.json({ success: false, message: 'Ukuran file maksimal adalah 10 MB' }, 400);
    }

    const rawExt = extname(file.name).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(rawExt)) {
      return c.json({
        success: false,
        message: 'Format file tidak didukung. Hanya file PDF, JPG, PNG, dan WebP yang diizinkan.',
      }, 400);
    }

    const buffer = await file.arrayBuffer();
    const validation = validateFileBufferWithExtension(buffer, rawExt);
    if (!validation.valid) {
      return c.json({
        success: false,
        message: validation.error || 'Format file tidak sesuai dengan konten biner dokumen.',
      }, 400);
    }

    const jwtPayload = c.get('jwtPayload');
    const ownerId = jwtPayload?.sub || 'admin';
    const safeOwnerId = ownerId.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const uniqueName = `${Date.now()}_${safeOwnerId}_${crypto.randomUUID().slice(0, 8)}_${safeName}`;
    const targetPath = join(DOCUMENTS_DIR, uniqueName);

    await Bun.write(targetPath, buffer);

    return c.json({
      success: true,
      data: {
        url: `/uploads/documents/${uniqueName}`,
        name: file.name,
        size: file.size,
        type: validation.detectedMime || file.type,
      },
    });
  } catch (err) {
    console.error('Error handling legal document upload:', err);
    return c.json({
      success: false,
      message: err instanceof Error ? err.message : 'Gagal mengunggah dokumen legalitas',
    }, 500);
  }
});

export default upload;
