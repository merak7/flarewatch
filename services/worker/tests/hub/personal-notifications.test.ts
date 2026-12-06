import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test';
import { isJsonObject, parsePersonalCommand, type Monitor } from '@flarewatch/shared';
import type { Env } from '../../src/env';
import { createHub } from '../helpers/hub';
import { down, up } from '../helpers/check-records';
import {
  sendPersonalEmail,
  sendPersonalTelegram,
  verifyPersonalBot,
  checkPersonalTelegramChat,
} from '../../src/notifications/personal-delivery';

const alice = 'alice@example.test';
const bob = 'bob@example.test';
const env: Env = {
  FLAREWATCH_ALLOWED_EMAILS: JSON.stringify([alice, bob]),
  FLAREWATCH_PERSONAL_EMAIL_FROM: 'alerts@example.test',
  RESEND_API_KEY: 'fake-resend-key',
  FLAREWATCH_TELEGRAM_BOT_TOKEN: 'fake-telegram-token',
};
const monitor: Monitor = {
  id: 'website',
  name: 'Internal Website',
  target: 'https://private.example.test',
  method: 'GET',
};
const outage = [{ monitor, check: { location: 'HEL', result: down('private response body') } }];
const online = [{ monitor, check: { location: 'HEL', result: up(12) } }];
const requests: { url: string; body: unknown; idempotency: string | null }[] = [];
let providerOk: boolean;

function telegramCode(): string {
  const challenge = requests.filter(({ url }) => url.endsWith('/sendMessage')).slice(-1)[0]?.body;
  const text = isJsonObject(challenge) && typeof challenge.text === 'string' ? challenge.text : '';
  const code = /code: (\d{4}) (\d{4})/.exec(text)?.slice(1).join('');
  if (!code) throw new Error('No code in Telegram message');
  return code;
}

beforeEach(() => {
  providerOk = true;
  requests.length = 0;
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(1000 * 1000);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      requests.push({ url, body, idempotency: new Headers(init?.headers).get('Idempotency-Key') });
      if (!providerOk) return new Response('provider refused', { status: 429 });
      if (url.endsWith('/getMe'))
        return Response.json({ ok: true, result: { username: 'AlliothUptime_bot' } });
      if (url.endsWith('/sendMessage') && isJsonObject(body)) {
        return Response.json({
          ok: true,
          result: { chat: { type: 'private', id: Number(body.chat_id) } },
        });
      }
      return Response.json({ id: 'message' });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('links a private chat only with its one-time code and disconnects without enabling by default', async () => {
  const { hub, db } = createHub(undefined, env);
  await expect(
    hub.personalSettings(alice, { action: 'telegram-start', chatId: '101' }),
  ).resolves.toMatchObject({ settings: { telegramPending: true } });
  const code = telegramCode();
  const message = requests[requests.length - 1]?.body;
  expect(message).toMatchObject({
    chat_id: '101',
    protect_content: true,
    reply_markup: { inline_keyboard: [[{ copy_text: { text: code } }]] },
  });
  expect(isJsonObject(message) && message.text).toContain('[FlareWatch]');
  const pending = db.prepare('SELECT digest FROM personal_challenges').get();
  expect(pending?.digest).not.toContain(code);
  expect(code).toMatch(/^\d{8}$/);
  const bareDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  expect(pending?.digest).not.toBe(btoa(String.fromCharCode(...new Uint8Array(bareDigest))));
  await expect(
    hub.personalSettings(bob, { action: 'telegram-confirm', code }),
  ).resolves.toMatchObject({ status: 400 });
  await expect(
    hub.personalSettings(bob, { action: 'telegram-start', chatId: '101' }),
  ).resolves.toMatchObject({ status: 429 });
  const copied = parsePersonalCommand({
    action: 'telegram-confirm',
    code: `[FlareWatch] Telegram linking code: ${code.slice(0, 4)} ${code.slice(4)}\nThis code expires in 10 minutes.`,
  });
  if (!copied || copied.action !== 'telegram-confirm') throw new Error('Expected a pasted code');
  await expect(hub.personalSettings(alice, copied)).resolves.toMatchObject({
    settings: { telegramLinked: true, telegramEnabled: false },
  });
  await expect(
    hub.personalSettings(alice, { action: 'telegram-confirm', code }),
  ).resolves.toMatchObject({ status: 400 });
  await expect(
    hub.personalSettings(alice, { action: 'test', channel: 'telegram' }),
  ).resolves.toHaveProperty('settings');
  await expect(
    hub.personalSettings(alice, { action: 'test', channel: 'telegram' }),
  ).resolves.toMatchObject({ status: 429 });
  await expect(hub.personalSettings(alice, { action: 'telegram-unlink' })).resolves.toMatchObject({
    settings: { telegramLinked: false },
  });
  await expect(
    hub.personalSettings(alice, { action: 'test', channel: 'telegram' }),
  ).resolves.toHaveProperty('error');
});

it('rejects expired codes, unavailable providers and chats linked to another current account', async () => {
  const { hub } = createHub(undefined, env);
  await hub.personalSettings(alice, { action: 'telegram-start', chatId: '101' });
  const expired = telegramCode();
  vi.setSystemTime(1600 * 1000);
  await expect(
    hub.personalSettings(alice, { action: 'telegram-confirm', code: expired }),
  ).resolves.toMatchObject({ status: 400 });

  await hub.personalSettings(alice, { action: 'telegram-start', chatId: '101' });
  await hub.personalSettings(alice, { action: 'telegram-confirm', code: telegramCode() });
  vi.setSystemTime(1660 * 1000);
  await hub.personalSettings(bob, { action: 'telegram-start', chatId: '101' });
  await expect(
    hub.personalSettings(bob, { action: 'telegram-confirm', code: telegramCode() }),
  ).resolves.toMatchObject({ status: 409 });

  providerOk = false;
  await expect(
    hub.personalSettings(bob, { action: 'test', channel: 'email' }),
  ).resolves.toMatchObject({ status: 502 });
  expect(requests[requests.length - 1]?.body).toMatchObject({
    to: [bob],
    subject: '[FlareWatch] Test notification',
  });
});

it('queues only selected events for each account and sends no targets or error bodies', async () => {
  const { hub } = createHub(undefined, env);
  await hub.personalSettings(alice, {
    action: 'save',
    preferences: { emailEnabled: true, telegramEnabled: false, events: ['down'] },
  });
  await hub.personalSettings(bob, {
    action: 'save',
    preferences: { emailEnabled: true, telegramEnabled: false, events: ['recovered'] },
  });
  hub.record(1000, outage);
  await hub.drainPersonalNotifications();
  hub.record(1020, outage); // Still down.
  hub.record(1030, online);
  vi.setSystemTime(1030 * 1000);
  await hub.drainPersonalNotifications();
  expect(requests.map(({ body }) => body)).toEqual([
    expect.objectContaining({ to: [alice], text: '[FlareWatch] Down · Internal Website' }),
    expect.objectContaining({ to: [bob], text: '[FlareWatch] Recovered · Internal Website' }),
  ]);
});

it('claims once across concurrent drains, retries with the same key, and drops revoked recipients', async () => {
  const { hub, db } = createHub(undefined, env);
  await hub.personalSettings(alice, { action: 'read', legacyEmailEnabled: true });
  await hub.personalSettings(bob, { action: 'read', legacyEmailEnabled: true });
  hub.record(1000, outage);

  providerOk = false;
  await Promise.all([hub.drainPersonalNotifications(), hub.drainPersonalNotifications()]);
  expect(requests).toHaveLength(2);
  const aliceRequest = requests.find(
    ({ body }) => isJsonObject(body) && [body.to].flat().includes(alice),
  );
  expect(aliceRequest?.idempotency).toBeTruthy();
  providerOk = true;
  vi.setSystemTime(1120 * 1000);
  const restarted = createHub(db, {
    ...env,
    FLAREWATCH_ALLOWED_EMAILS: JSON.stringify([alice]),
  }).hub;
  await restarted.drainPersonalNotifications();
  expect(requests).toHaveLength(3);
  expect(requests[requests.length - 1]).toMatchObject({
    idempotency: aliceRequest?.idempotency,
    body: { to: [alice] },
  });
  await expect(
    restarted.personalSettings(bob, { action: 'read', legacyEmailEnabled: true }),
  ).resolves.toMatchObject({ status: 403 });
});

it('delivers Telegram incident alerts only after opt-in and cancels the queue when unlinked', async () => {
  const { hub } = createHub(undefined, env);
  await hub.personalSettings(alice, { action: 'telegram-start', chatId: '101' });
  await hub.personalSettings(alice, { action: 'telegram-confirm', code: telegramCode() });
  await hub.personalSettings(alice, {
    action: 'save',
    preferences: { emailEnabled: false, telegramEnabled: true, events: ['down', 'recovered'] },
  });

  requests.length = 0;
  hub.record(1000, outage);
  await hub.drainPersonalNotifications();
  expect(requests).toHaveLength(1);
  expect(requests[0]?.body).toMatchObject({
    chat_id: '101',
    text: '[FlareWatch] Down · Internal Website',
  });

  vi.setSystemTime(1300 * 1000);
  hub.record(1300, online);
  await hub.personalSettings(alice, { action: 'telegram-unlink' });
  await hub.drainPersonalNotifications();
  expect(requests).toHaveLength(1);
});

it('diagnoses a rejected private chat without exposing the provider response', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.endsWith('/getMe'))
        return Response.json({ ok: true, result: { username: 'AlliothUptime_bot' } });
      return Response.json(
        { ok: false, description: 'Bad Request: chat not found (provider detail)' },
        { status: 400 },
      );
    }),
  );
  const { hub, db } = createHub(undefined, env);
  const result = await hub.personalSettings(alice, { action: 'telegram-start', chatId: '101' });
  expect(result).toEqual({
    status: 502,
    error:
      'Telegram could not find this private chat. Check your user ID and send /start to the bot from that account.',
  });
  expect(db.prepare('SELECT digest FROM personal_challenges').all()).toEqual([]);
});

it('checks a private chat while code sending is rate-limited without consuming linking attempts', async () => {
  const { hub, db } = createHub(undefined, env);
  await hub.personalSettings(alice, { action: 'telegram-start', chatId: '101' });
  await expect(
    hub.personalSettings(alice, { action: 'telegram-start', chatId: '101' }),
  ).resolves.toMatchObject({
    status: 429,
    error: 'Linking rate limit reached. Try again in 1 minute.',
  });

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const body: unknown = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
      requests.push({ url, body, idempotency: null });
      if (url.endsWith('/getMe'))
        return Response.json({ ok: true, result: { username: 'AlliothUptime_bot' } });
      return Response.json({ ok: true, result: { id: 101, type: 'private' } });
    }),
  );
  await expect(
    hub.personalSettings(alice, { action: 'telegram-check', chatId: '101' }),
  ).resolves.toHaveProperty('settings');
  expect(requests.filter(({ url }) => url.endsWith('/sendMessage'))).toHaveLength(1);
  expect(requests.filter(({ url }) => url.endsWith('/getChat'))).toHaveLength(1);
  expect(
    db
      .prepare("SELECT count FROM personal_limits WHERE key = 'link-hour:alice@example.test'")
      .get(),
  ).toMatchObject({ count: 1 });
});

it('rejects provider redirects without following them using the Workers redirect mode', async () => {
  const fetcher = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(null, { status: 302, headers: { Location: 'https://other.example.test/' } }),
  );
  vi.stubGlobal('fetch', fetcher);
  const token = 'test-token';
  await expect(verifyPersonalBot(token)).resolves.not.toBeNull();
  await expect(checkPersonalTelegramChat(token, '101')).resolves.not.toBeNull();
  await expect(sendPersonalTelegram(token, '101', 'Test')).resolves.not.toBeNull();
  await expect(sendPersonalEmail(env, alice, 'Test', 'redirect-test')).resolves.toBe(false);
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(fetcher.mock.calls.every(([, init]) => init?.redirect === 'manual')).toBe(true);
});

it('limits guesses for each numeric Telegram code and keeps outstanding legacy codes valid', async () => {
  const { hub, db } = createHub(undefined, env);
  await hub.personalSettings(alice, { action: 'telegram-start', chatId: '101' });
  const code = telegramCode();
  const wrong = code === '00000000' ? '00000001' : '00000000';
  for (let attempt = 0; attempt < 5; attempt++) {
    await expect(
      hub.personalSettings(alice, { action: 'telegram-confirm', code: wrong }),
    ).resolves.toMatchObject({ status: 400 });
  }
  await expect(
    hub.personalSettings(alice, { action: 'telegram-confirm', code }),
  ).resolves.toMatchObject({ status: 429 });

  const oldCode = 'A'.repeat(32);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(oldCode));
  db.prepare(
    'INSERT INTO personal_challenges (email, chat_id, digest, expires) VALUES (?, ?, ?, ?)',
  ).run(bob, '202', btoa(String.fromCharCode(...new Uint8Array(hash))), 1600);
  await expect(
    hub.personalSettings(bob, { action: 'telegram-confirm', code: oldCode }),
  ).resolves.toMatchObject({ settings: { telegramLinked: true } });
});

it('uses native Cloudflare Email Sending for tests and alerts without a Resend key', async () => {
  const send = vi.fn(async () => ({}));
  const { hub } = createHub(undefined, {
    FLAREWATCH_ALLOWED_EMAILS: JSON.stringify([alice]),
    FLAREWATCH_PERSONAL_EMAIL_FROM: 'alerts@example.test',
    PERSONAL_EMAIL: { send },
  });

  await expect(
    hub.personalSettings(alice, { action: 'test', channel: 'email' }),
  ).resolves.toMatchObject({ settings: { emailAvailable: true } });
  await hub.personalSettings(alice, {
    action: 'save',
    preferences: { emailEnabled: true, telegramEnabled: false, events: ['down'] },
  });
  hub.record(1000, outage);
  await hub.drainPersonalNotifications();

  expect(send).toHaveBeenNthCalledWith(1, {
    from: 'alerts@example.test',
    to: [alice],
    subject: '[FlareWatch] Test notification',
    text: '[FlareWatch] Test notification from your FlareWatch settings.',
  });
  expect(send).toHaveBeenNthCalledWith(2, {
    from: 'alerts@example.test',
    to: [alice],
    subject: '[FlareWatch] Monitoring update',
    text: '[FlareWatch] Down · Internal Website',
  });
  expect(requests).toHaveLength(0);
});

it('keeps the configured Cloudflare channel when a send fails, without falling back to Resend', async () => {
  const send = vi.fn(async () => {
    throw new Error('Provider rejected the email');
  });
  const { hub } = createHub(undefined, { ...env, PERSONAL_EMAIL: { send } });

  await expect(
    hub.personalSettings(alice, { action: 'test', channel: 'email' }),
  ).resolves.toMatchObject({ status: 502 });
  expect(send).toHaveBeenCalledTimes(1);
  expect(requests).toHaveLength(0);
});
