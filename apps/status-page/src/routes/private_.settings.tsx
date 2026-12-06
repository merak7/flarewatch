import { useState } from 'react';
import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';
import {
  PERSONAL_EVENTS,
  parsePersonalCommand,
  parseTelegramLinkCode,
  type PersonalCommand,
  type PersonalPreferences,
} from '@flarewatch/shared';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Field, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { PAGE_CONTAINER_CLASSES } from '@/lib/constants';
import { usePageHydrated } from '@/lib/hooks/use-page-hydration';
import { useHydrated } from '@/lib/hooks/use-hydrated';
import type { SettingsResult } from '@/lib/notification-preferences.server';

const readSettings = createServerFn({ method: 'GET' }).handler(async () => {
  const { personalSettings } = await import('@/lib/notification-preferences.server');
  return personalSettings(getRequest());
});

type SettingsCommand = Exclude<PersonalCommand, { action: 'read' }>;

const changeSettings = createServerFn({ method: 'POST' })
  .validator((input: SettingsCommand) => {
    const command = parsePersonalCommand(input);
    if (!command || command.action === 'read') throw new Error('Invalid notification request.');
    return command;
  })
  .handler(async ({ data }) => {
    const { personalSettings } = await import('@/lib/notification-preferences.server');
    return personalSettings(getRequest(), data);
  });

export const Route = createFileRoute('/private_/settings')({
  beforeLoad: ({ context }) => {
    if (!context.session.googleAccess)
      throw redirect({ to: '/login', search: { next: '/private/settings' } });
  },
  loader: () => readSettings(),
  component: SettingsPage,
});

function SettingsPage() {
  usePageHydrated();
  const hydrated = useHydrated();
  const result = Route.useLoaderData();
  return (
    <main className={PAGE_CONTAINER_CLASSES}>
      <div className="mx-auto grid max-w-xl gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">Notification settings</h1>
          <Link
            to="/private"
            search={{}}
            preload={false}
            className={buttonVariants({ variant: 'ghost' })}
          >
            Private dashboard
          </Link>
        </div>
        {'error' in result ? (
          <Alert variant="destructive">
            <AlertDescription>{result.error}</AlertDescription>
          </Alert>
        ) : (
          <SettingsForm key={result.settings.email} initial={result.settings} hydrated={hydrated} />
        )}
      </div>
    </main>
  );
}

type Settings = Extract<SettingsResult, { settings: unknown }>['settings'];
const EVENTS = { down: 'Monitor down', recovered: 'Monitor recovered' };

function SettingsForm({ initial, hydrated }: { initial: Settings; hydrated: boolean }) {
  const [settings, setSettings] = useState(initial);
  const [draft, setDraft] = useState<PersonalPreferences>(initial);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const disabled = !hydrated || busy;

  async function apply(data: SettingsCommand, success: string) {
    setBusy(true);
    setFeedback(null);
    const result = await changeSettings({ data }).catch((): SettingsResult => ({
      error: 'The request could not be completed. Try again.',
    }));
    setBusy(false);
    if ('error' in result) {
      setFeedback({ text: result.error, error: true });
      return;
    }
    setSettings(result.settings);
    if (data.action === 'save') setDraft(result.settings);
    if (data.action === 'telegram-confirm' || data.action === 'telegram-unlink')
      setDraft((previous) => ({ ...previous, telegramEnabled: false }));
    setFeedback({ text: success });
  }

  return (
    <div className="grid gap-5">
      <section className="grid gap-4 rounded-lg border bg-card p-4" aria-labelledby="delivery">
        <div>
          <h2 id="delivery" className="font-semibold">
            Delivery channels
          </h2>
          <p className="break-all text-sm text-muted-foreground">{settings.email}</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.emailEnabled}
              disabled={disabled || (!settings.emailAvailable && !draft.emailEnabled)}
              onChange={(event) => setDraft({ ...draft, emailEnabled: event.target.checked })}
            />
            Email notifications
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !settings.emailAvailable}
            onClick={() =>
              void apply({ action: 'test', channel: 'email' }, 'Email test accepted for delivery.')
            }
          >
            Send Email test
          </Button>
        </div>
        {!settings.emailAvailable && (
          <p className="text-sm text-muted-foreground">Email delivery is unavailable.</p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={draft.telegramEnabled}
              disabled={
                disabled ||
                !settings.telegramLinked ||
                (!settings.telegramAvailable && !draft.telegramEnabled)
              }
              onChange={(event) => setDraft({ ...draft, telegramEnabled: event.target.checked })}
            />
            Telegram notifications
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || !settings.telegramLinked || !settings.telegramAvailable}
            onClick={() =>
              void apply({ action: 'test', channel: 'telegram' }, 'Telegram test sent.')
            }
          >
            Send Telegram test
          </Button>
        </div>
        <fieldset disabled={disabled} className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">Events</legend>
          {PERSONAL_EVENTS.map((event) => (
            <label key={event} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.events.includes(event)}
                onChange={(change) =>
                  setDraft({
                    ...draft,
                    events: change.target.checked
                      ? [...draft.events, event]
                      : draft.events.filter((selected) => selected !== event),
                  })
                }
              />
              {EVENTS[event]}
            </label>
          ))}
        </fieldset>
        <div>
          <Button
            type="button"
            disabled={disabled}
            onClick={() =>
              void apply(
                {
                  action: 'save',
                  preferences: {
                    emailEnabled: draft.emailEnabled,
                    telegramEnabled: draft.telegramEnabled,
                    events: draft.events,
                  },
                },
                'Preferences saved.',
              )
            }
          >
            Save preferences
          </Button>
        </div>
      </section>

      <TelegramLink
        key={settings.telegramLinked ? 'linked' : 'unlinked'}
        settings={settings}
        disabled={disabled}
        apply={(command, success) => void apply(command, success)}
      />
      <p aria-live="polite" className={feedback?.error ? 'text-sm text-destructive' : 'text-sm'}>
        {feedback?.text}
      </p>
    </div>
  );
}

type TelegramLinkProps = {
  settings: Settings;
  disabled: boolean;
  apply: (command: SettingsCommand, success: string) => void;
};

function TelegramLink({ settings, disabled, apply }: TelegramLinkProps) {
  const [chatId, setChatId] = useState('');
  const [code, setCode] = useState('');
  return (
    <section className="grid gap-4 rounded-lg border bg-card p-4" aria-labelledby="telegram-link">
      <h2 id="telegram-link" className="font-semibold">
        Connect Telegram
      </h2>
      {settings.telegramLinked && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">Your private chat is linked.</p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => apply({ action: 'telegram-unlink' }, 'Telegram disconnected.')}
          >
            Disconnect Telegram
          </Button>
        </div>
      )}
      {!settings.telegramAvailable && (
        <p className="text-sm text-muted-foreground">Telegram delivery is unavailable.</p>
      )}
      {settings.telegramAvailable && !settings.telegramLinked && (
        <>
          <p className="text-sm text-muted-foreground">
            Start a private chat with{' '}
            <a
              href="https://t.me/AlliothUptime_bot"
              target="_blank"
              rel="noreferrer"
              className="text-foreground underline"
            >
              @AlliothUptime_bot
            </a>
            . Enter your numeric Telegram user ID to receive a code in that chat.
          </p>
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              apply(
                { action: 'telegram-start', chatId: chatId.trim() },
                'Check the bot chat for your linking code.',
              );
            }}
          >
            <Field className="min-w-40 flex-1">
              <FieldLabel htmlFor="telegram-chat">Telegram user ID</FieldLabel>
              <Input
                id="telegram-chat"
                inputMode="numeric"
                autoComplete="off"
                required
                maxLength={16}
                value={chatId}
                disabled={disabled}
                onChange={(event) => setChatId(event.target.value)}
              />
            </Field>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || !chatId.trim()}
              onClick={() =>
                apply(
                  { action: 'telegram-check', chatId: chatId.trim() },
                  'Telegram found your private chat. No linking code was sent.',
                )
              }
            >
              Check Telegram chat
            </Button>
            <Button type="submit" variant="outline" disabled={disabled || !chatId.trim()}>
              Send linking code
            </Button>
          </form>
          {settings.telegramPending && (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                const parsed = parseTelegramLinkCode(code);
                if (!parsed) return;
                apply(
                  { action: 'telegram-confirm', code: parsed },
                  'Telegram linked. Enable notifications and save to receive alerts.',
                );
              }}
            >
              <Field className="min-w-40 flex-1">
                <FieldLabel htmlFor="telegram-code">Linking code</FieldLabel>
                <Input
                  id="telegram-code"
                  inputMode="numeric"
                  placeholder="8 digits"
                  autoComplete="off"
                  required
                  spellCheck={false}
                  maxLength={32}
                  onPaste={(event) => {
                    const pasted = parseTelegramLinkCode(event.clipboardData.getData('text'));
                    if (!pasted) return;
                    event.preventDefault();
                    setCode(pasted);
                  }}
                  value={code}
                  disabled={disabled}
                  onChange={(event) => setCode(event.target.value)}
                />
              </Field>
              <Button type="submit" disabled={disabled || !parseTelegramLinkCode(code)}>
                Confirm link
              </Button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
