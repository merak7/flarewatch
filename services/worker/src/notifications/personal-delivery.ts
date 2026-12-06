import { isJsonObject } from '@flarewatch/shared';
import type { Env } from '../env';

const PREFIX = '[FlareWatch]';

export function personalAvailability(env: Env) {
  return {
    emailAvailable: Boolean(
      env.FLAREWATCH_PERSONAL_EMAIL_FROM && (env.PERSONAL_EMAIL || env.RESEND_API_KEY),
    ),
    telegramAvailable: Boolean(env.FLAREWATCH_TELEGRAM_BOT_TOKEN),
  };
}

export async function verifyPersonalBot(token: string): Promise<boolean> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    });
    const data: unknown = response.ok ? await response.json() : null;
    return (
      isJsonObject(data) &&
      data.ok === true &&
      isJsonObject(data.result) &&
      typeof data.result.username === 'string' &&
      data.result.username.toLowerCase() === 'alliothuptime_bot'
    );
  } catch {
    return false;
  }
}

export async function sendPersonalTelegram(
  token: string,
  chatId: string,
  text: string,
  copyCode?: string,
): Promise<boolean> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: `${PREFIX} ${text}`,
        link_preview_options: { is_disabled: true },
        protect_content: true,
        ...(copyCode && {
          reply_markup: {
            inline_keyboard: [[{ text: 'Copy linking code', copy_text: { text: copyCode } }]],
          },
        }),
      }),
      signal: AbortSignal.timeout(5_000),
    });
    const data: unknown = response.ok ? await response.json() : null;
    if (!isJsonObject(data) || data.ok !== true || !isJsonObject(data.result)) return false;
    const { chat } = data.result;
    return (
      isJsonObject(chat) &&
      chat.type === 'private' &&
      typeof chat.id === 'number' &&
      String(chat.id) === chatId
    );
  } catch {
    return false;
  }
}

export async function sendPersonalEmail(
  env: Env,
  email: string,
  text: string,
  key: string,
): Promise<boolean> {
  const from = env.FLAREWATCH_PERSONAL_EMAIL_FROM;
  if (!from) return false;
  const message = {
    from,
    to: [email],
    subject: `${PREFIX} ${text.startsWith('Test') ? 'Test notification' : 'Monitoring update'}`,
    text: `${PREFIX} ${text}`,
  };
  try {
    if (env.PERSONAL_EMAIL) {
      await env.PERSONAL_EMAIL.send(message);
      return true;
    }
    if (!env.RESEND_API_KEY) return false;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Idempotency-Key': `personal/${key}`,
      },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(5_000),
    });
    const data: unknown = response.ok ? await response.json() : null;
    return isJsonObject(data) && typeof data.id === 'string';
  } catch {
    return false;
  }
}
