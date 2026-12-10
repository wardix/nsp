import { describe, expect, test } from 'bun:test';
import { resolveListenOptions } from './listenOptions';

describe('resolveListenOptions', () => {
  test('uses default port 3000 and omits hostname when env is empty', () => {
    expect(resolveListenOptions({})).toEqual({ port: 3000 });
  });

  test('parses custom PORT and HOST=127.0.0.1 for local loopback binding', () => {
    expect(resolveListenOptions({ PORT: '8068', HOST: '127.0.0.1' })).toEqual({
      port: 8068,
      hostname: '127.0.0.1',
    });
  });

  test('trims whitespace on HOST and omits blank values', () => {
    expect(resolveListenOptions({ PORT: '8068', HOST: '  127.0.0.1  ' })).toEqual({
      port: 8068,
      hostname: '127.0.0.1',
    });
    expect(resolveListenOptions({ PORT: '8068', HOST: '   ' })).toEqual({
      port: 8068,
    });
  });

  test('falls back to 3000 when PORT is invalid', () => {
    expect(resolveListenOptions({ PORT: 'abc', HOST: '::1' })).toEqual({
      port: 3000,
      hostname: '::1',
    });
    expect(resolveListenOptions({ PORT: '-1' })).toEqual({ port: 3000 });
  });

  test('Bun.serve binds strictly to 127.0.0.1 when hostname is set', () => {
    const { hostname } = resolveListenOptions({ PORT: '0', HOST: '127.0.0.1' });
    const srv = Bun.serve({
      port: 0,
      hostname,
      fetch: () => new Response('ok'),
    });
    try {
      expect(srv.hostname).toBe('127.0.0.1');
    } finally {
      srv.stop(true);
    }
  });
});
