import {
  isJsonObject,
  parsePersonalPreferences,
  type AccessConfig,
  type PersonalCommand,
  type PersonalSettings,
} from '@flarewatch/shared';
import { requestPersonalNotifications } from './monitor-worker';
import { googleEmail } from './operator.server';
import { resolveRuntimeEnv } from './runtime-env';

export type SettingsResult = { settings: PersonalSettings & { email: string } } | { error: string };

async function legacyEmailEnabled(kv: KVNamespace | undefined, email: string): Promise<boolean> {
  if (!kv) return false;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
  const key =
    'notification-preferences:' +
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const raw = await kv.get(key);
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    return isJsonObject(value) && value.emailEnabled === true;
  } catch {
    return false;
  }
}

export async function personalSettings(
  request: Request,
  command?: Exclude<PersonalCommand, { action: 'read' }>,
  access?: AccessConfig,
): Promise<SettingsResult> {
  if (command && request.headers.get('Origin') !== new URL(request.url).origin)
    return { error: 'Invalid request origin.' };

  try {
    const env = await resolveRuntimeEnv();
    const email = await googleEmail(env, request, access);
    if (!email) return { error: 'Sign in with an authorized Google account.' };
    const response = await requestPersonalNotifications(
      email,
      command ?? {
        action: 'read',
        legacyEmailEnabled: await legacyEmailEnabled(env.FLAREWATCH_STATE, email),
      },
    );
    const data: unknown = await response.json();
    if (isJsonObject(data)) {
      if (!response.ok && typeof data.error === 'string') return { error: data.error };
      if (response.ok && isJsonObject(data.settings)) {
        const raw = data.settings;
        const preferences = parsePersonalPreferences(raw);
        if (preferences)
          return {
            settings: {
              ...preferences,
              email,
              emailAvailable: raw.emailAvailable === true,
              telegramAvailable: raw.telegramAvailable === true,
              telegramLinked: raw.telegramLinked === true,
              telegramPending: raw.telegramPending === true,
            },
          };
      }
    }
  } catch {
    // Keep service binding and provider errors out of responses and logs.
  }
  return { error: 'Notification settings are temporarily unavailable.' };
}
