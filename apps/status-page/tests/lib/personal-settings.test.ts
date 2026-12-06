import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { isJsonObject, type AccessConfig } from '@flarewatch/shared';
import { personalSettings } from '@/lib/notification-preferences.server';
import { googleEmail, resolvePrincipal, sessionCookie, startSession } from '@/lib/operator.server';
import { stubMonitorWorker } from '../helpers/bindings';
import { memoryKv } from '../helpers/kv';

const access: AccessConfig = {
  providers: [
    { id: 'google', name: 'Google', issuer: 'https://accounts.google.com', clientId: 'fixture' },
  ],
};
const url = 'https://status.test/private/settings';
const identity = {
  kind: 'provider',
  provider: 'google',
  name: 'Member',
  email: 'Member@example.test',
  emailVerified: true,
  groups: [],
} as const;

async function session(emailVerified = true) {
  const kv = memoryKv();
  const id = await startSession(kv, null, { ...identity, emailVerified, groups: [] });
  const cookie = sessionCookie(new Request(url), id).split(';')[0] ?? '';
  const request = (origin = 'https://status.test') =>
    new Request(url, { method: 'POST', headers: { Origin: origin, Cookie: cookie } });
  return { kv, request };
}

afterEach(() => vi.unstubAllGlobals());

describe('personal settings authorization', () => {
  it('uses exact verified Google email, with operator precedence and immediate revocation', async () => {
    const { kv, request } = await session();
    const env = {
      FLAREWATCH_STATE: kv,
      FLAREWATCH_ALLOWED_EMAILS: '["member@example.test", "*@example.test", "group:all"]',
    };
    expect((await resolvePrincipal(env, request(), access))?.role).toBe('member');
    expect(await googleEmail(env, request(), access)).toBe('member@example.test');
    expect(
      (
        await resolvePrincipal(
          { ...env, FLAREWATCH_ADMIN_EMAILS: '["Member@example.test"]' },
          request(),
          access,
        )
      )?.role,
    ).toBe('operator');
    const revoked = { ...env, FLAREWATCH_ALLOWED_EMAILS: '["*@example.test"]' };
    expect(await googleEmail(revoked, request(), access)).toBeNull();
    expect(await resolvePrincipal(revoked, request(), access)).toBeNull();

    const unverified = await session(false);
    expect(
      await googleEmail({ ...env, FLAREWATCH_STATE: unverified.kv }, unverified.request(), access),
    ).toBeNull();
  });

  it('rejects cross-origin, missing-session and revoked requests before calling the worker', async () => {
    const { kv, request } = await session();
    const fetcher = vi.fn(async () => Response.json({}));
    stubMonitorWorker(fetcher, { FLAREWATCH_STATE: kv, FLAREWATCH_ALLOWED_EMAILS: '[]' });
    expect(
      await personalSettings(request('https://other.test'), { action: 'test', channel: 'email' }),
    ).toEqual({ error: 'Invalid request origin.' });
    expect(await personalSettings(request())).toEqual({
      error: 'Sign in with an authorized Google account.',
    });
    expect(await personalSettings(new Request(url))).toEqual({
      error: 'Sign in with an authorized Google account.',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('derives the destination from the session and forwards an existing KV opt-in', async () => {
    const { kv, request } = await session();
    const email = 'member@example.test';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
    const key =
      'notification-preferences:' +
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    await kv.put(key, JSON.stringify({ emailEnabled: true }));
    const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
      const body: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : 'null');
      expect(isJsonObject(body) && body.email).toBe(email);
      expect(isJsonObject(body) && body.command).toEqual({
        action: 'read',
        legacyEmailEnabled: true,
      });
      return Response.json({
        settings: { emailEnabled: true, telegramEnabled: false, events: ['down'] },
      });
    });
    stubMonitorWorker(fetcher, {
      FLAREWATCH_STATE: kv,
      FLAREWATCH_ALLOWED_EMAILS: JSON.stringify([email]),
    });
    expect(await personalSettings(request(), undefined, access)).toMatchObject({
      settings: { email, emailEnabled: true },
    });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      'https://internal/personal-notifications',
      expect.objectContaining({ method: 'POST' }),
    );
  });
});
