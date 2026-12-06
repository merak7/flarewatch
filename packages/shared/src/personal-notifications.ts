import { isJsonObject } from './utils';

export const PERSONAL_EVENTS = ['down', 'recovered'] as const;
export type PersonalEvent = (typeof PERSONAL_EVENTS)[number];
export type PersonalChannel = 'email' | 'telegram';
export type PersonalPreferences = {
  emailEnabled: boolean;
  telegramEnabled: boolean;
  events: PersonalEvent[];
};
export type PersonalSettings = PersonalPreferences & {
  telegramLinked: boolean;
  emailAvailable: boolean;
  telegramAvailable: boolean;
  telegramPending: boolean;
};
export type PersonalCommand =
  | { action: 'read'; legacyEmailEnabled: boolean }
  | { action: 'save'; preferences: PersonalPreferences }
  | { action: 'telegram-start' | 'telegram-check'; chatId: string }
  | { action: 'telegram-confirm'; code: string }
  | { action: 'telegram-unlink' }
  | { action: 'test'; channel: PersonalChannel };

export type PersonalAccessEnv = {
  FLAREWATCH_ADMIN_EMAILS?: string;
  FLAREWATCH_ALLOWED_EMAILS?: string;
};

export function isPersonalEmail(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 254 &&
    /^[^\s@*,:;<>()[\]"\\]+@[^\s@*,:;<>()[\]"\\]+\.[^\s@*,:;<>()[\]"\\]+$/.test(value)
  );
}

export function parseEmailAllowlist(raw: string | undefined): string[] {
  try {
    const values: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(values)
      ? [...new Set(values.filter(isPersonalEmail).map((value) => value.toLowerCase()))]
      : [];
  } catch {
    return [];
  }
}

export function parsePersonalPreferences(value: unknown): PersonalPreferences | null {
  if (
    !isJsonObject(value) ||
    typeof value.emailEnabled !== 'boolean' ||
    typeof value.telegramEnabled !== 'boolean' ||
    !Array.isArray(value.events) ||
    value.events.length > PERSONAL_EVENTS.length ||
    value.events.some((event) => event !== 'down' && event !== 'recovered')
  )
    return null;
  const { events } = value;
  return {
    emailEnabled: value.emailEnabled,
    telegramEnabled: value.telegramEnabled,
    events: PERSONAL_EVENTS.filter((event) => events.includes(event)),
  };
}

export function parseTelegramLinkCode(value: string): string | null {
  if (value.length > 1024) return null;
  const text = value.trim();
  const code = /(?:^|\s)Telegram linking code:[ \t]*([^\r\n]+)/.exec(text)?.[1]?.trim() ?? text;
  if (/^\d{4}[ -]?\d{4}$/.test(code)) return code.replace(/[ -]/g, '');
  if (/^[A-Za-z0-9_-]{32}$/.test(code)) return code;
  return null;
}

export function parsePersonalCommand(value: unknown): PersonalCommand | null {
  if (!isJsonObject(value)) return null;
  switch (value.action) {
    case 'read':
      return { action: 'read', legacyEmailEnabled: value.legacyEmailEnabled === true };
    case 'save': {
      const preferences = parsePersonalPreferences(value.preferences);
      return preferences ? { action: 'save', preferences } : null;
    }
    case 'telegram-start':
    case 'telegram-check':
      return typeof value.chatId === 'string' &&
        /^[1-9]\d{0,15}$/.test(value.chatId) &&
        Number(value.chatId) < 2 ** 52
        ? { action: value.action, chatId: value.chatId }
        : null;
    case 'telegram-confirm': {
      const code = typeof value.code === 'string' ? parseTelegramLinkCode(value.code) : null;
      return code ? { action: 'telegram-confirm', code } : null;
    }
    case 'telegram-unlink':
      return { action: 'telegram-unlink' };
    case 'test':
      return value.channel === 'email' || value.channel === 'telegram'
        ? { action: 'test', channel: value.channel }
        : null;
    default:
      return null;
  }
}
