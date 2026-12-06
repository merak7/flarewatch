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

export async function verifyPersonalBot(token: string): Promise<string | null> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 401 || response.status === 404)
      return 'Telegram rejected the bot token used by FlareWatch.';
    if (!response.ok) return 'Telegram could not verify the bot right now.';
    const data: unknown = await response.json();
    if (
      !isJsonObject(data) ||
      data.ok !== true ||
      !isJsonObject(data.result) ||
      typeof data.result.username !== 'string'
    )
      return 'Telegram returned an unexpected response while verifying the bot.';
    return data.result.username.toLowerCase() === 'alliothuptime_bot'
      ? null
      : 'The configured Telegram token belongs to a different bot.';
  } catch {
    return 'FlareWatch could not reach Telegram to verify the bot.';
  }
}

function telegramChatFailure(status: number, data: unknown): string {
  const detail =
    isJsonObject(data) && typeof data.description === 'string'
      ? data.description.toLowerCase()
      : '';
  if (detail.includes('chat not found') || detail.includes("can't initiate conversation"))
    return 'Telegram could not find this private chat. Check your user ID and send /start to the bot from that account.';
  if (detail.includes('bot was blocked'))
    return 'Telegram says the bot is blocked. Unblock it in Telegram and send /start.';
  if (status === 429) return 'Telegram is limiting requests to the bot. Try again later.';
  return `Telegram rejected the private chat request (HTTP ${status}).`;
}

function matchesPrivateChat(value: unknown, chatId: string): boolean {
  return (
    isJsonObject(value) &&
    value.type === 'private' &&
    typeof value.id === 'number' &&
    String(value.id) === chatId
  );
}

export async function checkPersonalTelegramChat(
  token: string,
  chatId: string,
): Promise<string | null> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/getChat`, {
      method: 'POST',
      redirect: 'manual',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId }),
      signal: AbortSignal.timeout(5_000),
    });
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) return telegramChatFailure(response.status, data);
    if (!isJsonObject(data) || data.ok !== true || !matchesPrivateChat(data.result, chatId))
      return 'Telegram did not confirm the expected private chat.';
    return null;
  } catch {
    return 'FlareWatch could not reach Telegram to check this private chat.';
  }
}

export async function sendPersonalTelegram(
  token: string,
  chatId: string,
  text: string,
  copyCode?: string,
): Promise<string | null> {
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
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) return telegramChatFailure(response.status, data);
    if (!isJsonObject(data) || data.ok !== true || !isJsonObject(data.result))
      return 'Telegram did not confirm delivery.';
    if (!matchesPrivateChat(data.result.chat, chatId))
      return 'Telegram did not confirm the expected private chat.';
    return null;
  } catch {
    return 'FlareWatch could not reach Telegram to send the message.';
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
