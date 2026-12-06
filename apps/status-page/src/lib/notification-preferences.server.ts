import { getRequest } from '@tanstack/react-start/server';
import { requireGoogleEmail } from './operator.server';
import { resolveRuntimeEnv } from './runtime-env';

export type NotificationPreferences = {
  emailEnabled: boolean;
};

async function account() {
  const env = await resolveRuntimeEnv();
  const email = await requireGoogleEmail(env, getRequest());
  const kv = env.FLAREWATCH_STATE;
  if (!kv) throw new Error('FLAREWATCH_STATE binding not found');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
  const key = 'notification-preferences:' +
    Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return { kv, key, email };
}

export async function readNotificationPreferences() {
  const { kv, key, email } = await account();
  const raw = await kv.get(key);
  let emailEnabled = false;
  if (raw) {
    try {
      emailEnabled = JSON.parse(raw)?.emailEnabled === true;
    } catch {
      // Invalid stored preferences default to disabled.
    }
  }
  return { email, emailEnabled };
}

export async function saveNotificationPreferences(preferences: NotificationPreferences) {
  const { kv, key } = await account();
  if (typeof preferences.emailEnabled !== 'boolean') throw new Error('Invalid preferences');
  await kv.put(key, JSON.stringify({ emailEnabled: preferences.emailEnabled }));
}
