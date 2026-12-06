import {
  PERSONAL_EVENTS,
  parseEmailAllowlist,
  timingSafeEqual,
  type PersonalChannel,
  type PersonalCommand,
  type PersonalEvent,
  type PersonalPreferences,
  type PersonalSettings,
} from '@flarewatch/shared';
import type { Env } from '../env';
import {
  personalAvailability,
  sendPersonalEmail,
  sendPersonalTelegram,
  checkPersonalTelegramChat,
  verifyPersonalBot,
} from '../notifications/personal-delivery';
import { parseJson, type Sql } from './sql';

const CHALLENGE_TTL = 600;
const DELIVERY_TTL = 3600;
const OUTBOX_LIMIT = 500;
const MAX_ATTEMPTS = 3;

type Account = {
  email: string;
  email_enabled: number;
  telegram_enabled: number;
  events: string;
  chat_id: string | null;
};
type Challenge = { chat_id: string; digest: string; expires: number };
type OutboxItem = {
  id: string;
  email: string;
  channel: PersonalChannel;
  message: string;
  attempts: number;
};
export type PersonalResult = { settings: PersonalSettings } | { error: string; status: number };
export type PersonalUpdate = { kind: PersonalEvent; name: string };

const refusal = (error: string, status = 400): PersonalResult => ({ error, status });

function enabledEvents(raw: string): PersonalEvent[] {
  const values = parseJson(raw);
  return Array.isArray(values) ? PERSONAL_EVENTS.filter((event) => values.includes(event)) : [];
}

async function digest(code: string, email: string, token?: string): Promise<string> {
  const encoder = new TextEncoder();
  let hash: ArrayBuffer;
  if (token) {
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(token),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    hash = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(JSON.stringify(['flarewatch-telegram-link', email, code])),
    );
  } else {
    // Accept outstanding 32-character codes from before the numeric format.
    hash = await crypto.subtle.digest('SHA-256', encoder.encode(code));
  }
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

function challengeCode(): string {
  const range = 100_000_000;
  const limit = Math.floor(2 ** 32 / range) * range;
  const buffer = new Uint32Array(1);
  let value: number;
  do {
    value = crypto.getRandomValues(buffer)[0]!;
  } while (value >= limit);
  return String(value % range).padStart(8, '0');
}

function formatUpdates(updates: PersonalUpdate[]): string {
  const lines = updates.slice(0, 20).map(({ kind, name }) => {
    const label = kind === 'down' ? 'Down' : 'Recovered';
    return `${label} · ${name.replace(/\s+/g, ' ').slice(0, 120)}`;
  });
  if (updates.length > lines.length) lines.push(`+${updates.length - lines.length} more events`);
  return lines.join('\n');
}

export class PersonalNotifications {
  private readonly allowed: Set<string>;
  private readonly availability: ReturnType<typeof personalAvailability>;

  constructor(
    private readonly sql: Sql,
    private readonly env: Env,
  ) {
    this.allowed = new Set([
      ...parseEmailAllowlist(env.FLAREWATCH_ADMIN_EMAILS),
      ...parseEmailAllowlist(env.FLAREWATCH_ALLOWED_EMAILS),
    ]);
    this.availability = personalAvailability(env);
  }

  private account(email: string): Account | undefined {
    return this.sql.exec<Account>('SELECT * FROM personal_preferences WHERE email = ?', email)[0];
  }

  private challenge(email: string): Challenge | undefined {
    return this.sql.exec<Challenge>('SELECT * FROM personal_challenges WHERE email = ?', email)[0];
  }

  private settings(email: string, now: number): PersonalResult {
    const row = this.account(email);
    return {
      settings: {
        ...this.availability,
        emailEnabled: Boolean(row?.email_enabled),
        telegramEnabled: Boolean(row?.telegram_enabled),
        events: row ? enabledEvents(row.events) : [...PERSONAL_EVENTS],
        telegramLinked: Boolean(row?.chat_id),
        telegramPending: (this.challenge(email)?.expires ?? 0) > now,
      },
    };
  }

  private admit(key: string, now: number, seconds: number, max = 1): boolean {
    return (
      this.sql.exec(
        `INSERT INTO personal_limits (key, next_at, count) VALUES (?, ?, 1)
       ON CONFLICT (key) DO UPDATE SET
         next_at = CASE WHEN next_at <= ? THEN excluded.next_at ELSE next_at END,
         count = CASE WHEN next_at <= ? THEN 1 ELSE count + 1 END
       WHERE next_at <= ? OR count < ? RETURNING key`,
        key,
        now + seconds,
        now,
        now,
        now,
        max,
      ).length > 0
    );
  }

  async command(email: string, command: PersonalCommand, now: number): Promise<PersonalResult> {
    if (!this.allowed.has(email)) return refusal('Access denied.', 403);
    switch (command.action) {
      case 'read':
        if (command.legacyEmailEnabled) {
          this.sql.exec(
            'INSERT OR IGNORE INTO personal_preferences (email, email_enabled) VALUES (?, 1)',
            email,
          );
        }
        break;
      case 'save':
        if (!this.save(email, command.preferences))
          return refusal('Link Telegram before enabling its notifications.');
        break;
      case 'telegram-check': {
        const token = this.env.FLAREWATCH_TELEGRAM_BOT_TOKEN;
        if (!token) return refusal('Telegram delivery is unavailable.', 503);
        if (
          !this.admit(`chat-check:${email}`, now, 60) ||
          !this.admit(`chat-check-hour:${email}`, now, 3600, 5)
        )
          return refusal('Telegram chat check rate limit reached. Try again later.', 429);
        const failure =
          (await verifyPersonalBot(token)) ??
          (await checkPersonalTelegramChat(token, command.chatId));
        if (failure) return refusal(failure, 502);
        break;
      }
      case 'telegram-start':
        return this.startLink(email, command.chatId, now);
      case 'telegram-confirm':
        return this.confirmLink(email, command.code, now);
      case 'telegram-unlink':
        this.sql.transaction(() => {
          this.sql.exec('DELETE FROM personal_challenges WHERE email = ?', email);
          this.sql.exec(
            'UPDATE personal_preferences SET chat_id = NULL, telegram_enabled = 0 WHERE email = ?',
            email,
          );
          this.sql.exec(
            "DELETE FROM personal_outbox WHERE email = ? AND channel = 'telegram'",
            email,
          );
        });
        break;
      case 'test': {
        const account = this.account(email);
        if (command.channel === 'email' && !this.availability.emailAvailable)
          return refusal('Email delivery is unavailable.', 503);
        if (
          command.channel === 'telegram' &&
          (!account?.chat_id || !this.availability.telegramAvailable)
        )
          return refusal('Link Telegram and check that delivery is available.');
        if (!this.admit(`test:${command.channel}:${email}`, now, 60))
          return refusal('Wait a minute before sending another test.', 429);
        if (!this.admit(`test-hour:${command.channel}:${email}`, now, 3600, 5))
          return refusal('Hourly test limit reached. Try again later.', 429);
        const message = 'Test notification from your FlareWatch settings.';
        const delivered =
          command.channel === 'email'
            ? await sendPersonalEmail(this.env, email, message, crypto.randomUUID())
            : (await sendPersonalTelegram(
                this.env.FLAREWATCH_TELEGRAM_BOT_TOKEN!,
                account!.chat_id!,
                message,
              )) === null;
        if (!delivered) return refusal('The provider could not deliver the test.', 502);
        break;
      }
      default: {
        const exhaustive: never = command;
        return exhaustive;
      }
    }
    return this.settings(email, now);
  }

  private save(email: string, preferences: PersonalPreferences): boolean {
    return this.sql.transaction(() => {
      const current = this.account(email);
      if (preferences.telegramEnabled && !current?.chat_id) return false;
      const events = JSON.stringify(preferences.events);
      const emailEnabled = Number(preferences.emailEnabled);
      const telegramEnabled = Number(preferences.telegramEnabled);
      if (
        current &&
        current.events === events &&
        current.email_enabled === emailEnabled &&
        current.telegram_enabled === telegramEnabled
      )
        return true;
      this.sql.exec(
        `INSERT INTO personal_preferences (email, email_enabled, telegram_enabled, events)
         VALUES (?, ?, ?, ?) ON CONFLICT (email) DO UPDATE SET
         email_enabled = excluded.email_enabled, telegram_enabled = excluded.telegram_enabled,
         events = excluded.events`,
        email,
        emailEnabled,
        telegramEnabled,
        events,
      );
      if (current?.events !== events) {
        this.sql.exec('DELETE FROM personal_outbox WHERE email = ?', email);
      } else {
        if (!emailEnabled)
          this.sql.exec("DELETE FROM personal_outbox WHERE email = ? AND channel = 'email'", email);
        if (!telegramEnabled)
          this.sql.exec(
            "DELETE FROM personal_outbox WHERE email = ? AND channel = 'telegram'",
            email,
          );
      }
      return true;
    });
  }

  private async startLink(email: string, chatId: string, now: number): Promise<PersonalResult> {
    const token = this.env.FLAREWATCH_TELEGRAM_BOT_TOKEN;
    if (!token) return refusal('Telegram delivery is unavailable.', 503);
    const code = challengeCode();
    const hashed = await digest(code, email, token);
    const limits = [
      { key: `link:${email}`, seconds: 60, max: 1 },
      { key: `chat:${chatId}`, seconds: 60, max: 1 },
      { key: `link-hour:${email}`, seconds: 3600, max: 5 },
      { key: `chat-hour:${chatId}`, seconds: 3600, max: 5 },
    ];
    const waitSeconds = this.sql.transaction(() => {
      let wait = 0;
      for (const { key, max } of limits) {
        const [row] = this.sql.exec<{ next_at: number }>(
          'SELECT next_at FROM personal_limits WHERE key = ? AND count >= ? AND next_at > ?',
          key,
          max,
          now,
        );
        if (row) wait = Math.max(wait, row.next_at - now);
      }
      if (wait > 0) return wait;
      for (const { key, seconds, max } of limits) this.admit(key, now, seconds, max);
      this.sql.exec(
        `INSERT INTO personal_challenges (email, chat_id, digest, expires) VALUES (?, ?, ?, ?)
         ON CONFLICT (email) DO UPDATE SET
         chat_id = excluded.chat_id, digest = excluded.digest, expires = excluded.expires`,
        email,
        chatId,
        hashed,
        now + CHALLENGE_TTL,
      );
      return 0;
    });
    if (waitSeconds > 0) {
      const unit = waitSeconds < 60 ? 'second' : 'minute';
      const amount = unit === 'second' ? waitSeconds : Math.ceil(waitSeconds / 60);
      return refusal(
        `Linking rate limit reached. Try again in ${amount} ${unit}${amount === 1 ? '' : 's'}.`,
        429,
      );
    }
    const failure =
      (await verifyPersonalBot(token)) ??
      (await sendPersonalTelegram(
        token,
        chatId,
        `Telegram linking code: ${code.slice(0, 4)} ${code.slice(4)}\nThis code expires in 10 minutes. Enter it only in your FlareWatch settings. If you did not request it, ignore this message.`,
        code,
      ));
    if (failure) {
      this.sql.exec(
        'DELETE FROM personal_challenges WHERE email = ? AND digest = ?',
        email,
        hashed,
      );
      return refusal(failure, 502);
    }
    return this.settings(email, now);
  }

  private async confirmLink(email: string, code: string, now: number): Promise<PersonalResult> {
    const token = this.env.FLAREWATCH_TELEGRAM_BOT_TOKEN;
    if (code.length === 8 && !token) return refusal('Telegram delivery is unavailable.', 503);
    const hashed = await digest(code, email, code.length === 8 ? token : undefined);
    return this.sql.transaction(() => {
      const pending = this.challenge(email);
      if (!pending || pending.expires <= now)
        return refusal('There is no active code for this account. Request a new code.');
      if (
        !this.admit(`confirm:${pending.expires}:${pending.digest}`, now, pending.expires - now, 5)
      )
        return refusal('Too many attempts for this code. Request a new linking code.', 429);
      if (!timingSafeEqual(pending.digest, hashed))
        return refusal(
          'This code does not match. Paste the code from the latest message sent by the bot.',
        );
      const [owner] = this.sql.exec<{ email: string }>(
        'SELECT email FROM personal_preferences WHERE chat_id = ?',
        pending.chat_id,
      );
      if (owner && owner.email !== email && this.allowed.has(owner.email))
        return refusal('This Telegram chat is already linked.', 409);
      if (owner && owner.email !== email) {
        this.sql.exec(
          'UPDATE personal_preferences SET chat_id = NULL, telegram_enabled = 0 WHERE email = ?',
          owner.email,
        );
        this.sql.exec(
          "DELETE FROM personal_outbox WHERE email = ? AND channel = 'telegram'",
          owner.email,
        );
      }
      this.sql.exec('DELETE FROM personal_challenges WHERE email = ?', email);
      this.sql.exec(
        `INSERT INTO personal_preferences (email, chat_id) VALUES (?, ?)
         ON CONFLICT (email) DO UPDATE SET chat_id = excluded.chat_id, telegram_enabled = 0`,
        email,
        pending.chat_id,
      );
      this.sql.exec("DELETE FROM personal_outbox WHERE email = ? AND channel = 'telegram'", email);
      return this.settings(email, now);
    });
  }

  /** Called in the same transaction as the incident transitions. */
  enqueue(updates: PersonalUpdate[], now: number): void {
    if (
      !updates.length ||
      !this.allowed.size ||
      (!this.availability.emailAvailable && !this.availability.telegramAvailable)
    )
      return;
    const accounts = this.sql.exec<Account>(
      `SELECT * FROM personal_preferences
       WHERE email IN (SELECT value FROM json_each(?)) AND (email_enabled OR telegram_enabled)
       ORDER BY email`,
      JSON.stringify([...this.allowed]),
    );
    if (!accounts.length) return;
    const [count] = this.sql.exec<{ total: number }>(
      'SELECT count(*) AS total FROM personal_outbox',
    );
    let room = OUTBOX_LIMIT - (count?.total ?? 0);
    for (const account of accounts) {
      const events = enabledEvents(account.events);
      const matching = updates.filter(({ kind }) => events.includes(kind));
      if (!matching.length) continue;
      const message = formatUpdates(matching);
      for (const channel of ['email', 'telegram'] as const) {
        const enabled =
          channel === 'email'
            ? account.email_enabled && this.availability.emailAvailable
            : account.telegram_enabled && account.chat_id && this.availability.telegramAvailable;
        if (!enabled) continue;
        if (room <= 0) {
          console.warn('Personal notification queue is full');
          return;
        }
        this.sql.exec(
          `INSERT INTO personal_outbox (id, email, channel, message, next_at, expires)
           VALUES (?, ?, ?, ?, ?, ?)`,
          crypto.randomUUID(),
          account.email,
          channel,
          message,
          now,
          now + DELIVERY_TTL,
        );
        room--;
      }
    }
  }

  async drain(now: number): Promise<void> {
    if (
      !this.allowed.size &&
      !this.availability.emailAvailable &&
      !this.availability.telegramAvailable
    )
      return;
    const items = this.sql.transaction(() => {
      this.sql.exec('DELETE FROM personal_limits WHERE next_at <= ?', now);
      this.sql.exec('DELETE FROM personal_challenges WHERE expires <= ?', now);
      this.sql.exec('DELETE FROM personal_outbox WHERE expires <= ?', now);
      return this.sql.exec<OutboxItem>(
        `UPDATE personal_outbox SET attempts = attempts + 1, next_at = ?
         WHERE id IN (SELECT id FROM personal_outbox WHERE next_at <= ? ORDER BY next_at LIMIT 10)
         RETURNING id, email, channel, message, attempts`,
        now + 120,
        now,
      );
    });
    await Promise.all(
      items.map(async (item) => {
        // Re-read membership and settings at delivery time, including after a retry.
        const account = this.allowed.has(item.email) ? this.account(item.email) : undefined;
        const target =
          item.channel === 'email'
            ? account?.email_enabled && this.availability.emailAvailable && item.email
            : account?.telegram_enabled && this.availability.telegramAvailable && account.chat_id;
        if (item.attempts > MAX_ATTEMPTS || !target) {
          this.sql.exec(
            'DELETE FROM personal_outbox WHERE id = ? AND attempts = ?',
            item.id,
            item.attempts,
          );
          return;
        }
        const delivered =
          item.channel === 'email'
            ? await sendPersonalEmail(this.env, target, item.message, item.id)
            : (await sendPersonalTelegram(
                this.env.FLAREWATCH_TELEGRAM_BOT_TOKEN!,
                target,
                item.message,
              )) === null;
        if (delivered || item.attempts === MAX_ATTEMPTS) {
          this.sql.exec(
            'DELETE FROM personal_outbox WHERE id = ? AND attempts = ?',
            item.id,
            item.attempts,
          );
          if (!delivered)
            console.warn('Personal notification delivery attempts exhausted', {
              channel: item.channel,
            });
        }
      }),
    );
  }
}
