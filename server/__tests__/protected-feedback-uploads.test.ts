import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { signTestToken as sign } from "./helpers/testAuth";
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { app } from '../index';
import { secretKey } from '../middleware';

const NativeRequest = (globalThis as any).NativeRequest || Request;
const FEEDBACKS_DIR = join(process.cwd(), 'uploads', 'feedbacks');
const TEST_FILENAME = `test-feedback-${Date.now()}.png`;
const TEST_FILE_PATH = join(FEEDBACKS_DIR, TEST_FILENAME);

describe('Protected Feedback Uploads (#380)', () => {
  beforeAll(() => {
    mkdirSync(FEEDBACKS_DIR, { recursive: true });
    writeFileSync(TEST_FILE_PATH, 'fake-png-bytes');
  });

  afterAll(() => {
    rmSync(TEST_FILE_PATH, { force: true });
  });

  it('rejects unauthenticated requests to /uploads/feedbacks/* with 401', async () => {
    const res = await app.request(`/uploads/feedbacks/${TEST_FILENAME}`);
    expect(res.status).toBe(401);
  });

  it('rejects non-admin non-owner member requests with 403', async () => {
    const memberToken = await sign(
      { sub: 'member-unrelated-1', role: 'member', exp: Math.floor(Date.now() / 1000) + 300 },
      secretKey
    );

    const res = await app.request(`/uploads/feedbacks/${TEST_FILENAME}`, {
      headers: { Authorization: `Bearer ${memberToken}` },
    });
    expect(res.status).toBe(403);
  });

  it('rejects ?token= query parameter and allows authenticated admin requests via HttpOnly accessToken cookie', async () => {
    const adminToken = await sign(
      { sub: 'admin-1', role: 'admin', exp: Math.floor(Date.now() / 1000) + 300 },
      secretKey
    );

    const queryRes = await app.request(
      `/uploads/feedbacks/${TEST_FILENAME}?token=${encodeURIComponent(adminToken)}`
    );
    expect(queryRes.status).toBe(401);

    const cookieRes = await app.fetch(
      new NativeRequest(`http://localhost/uploads/feedbacks/${TEST_FILENAME}`, {
        headers: { Cookie: `accessToken=${adminToken}` },
      })
    );
    expect(cookieRes.status).toBe(200);
    expect(cookieRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });
});
