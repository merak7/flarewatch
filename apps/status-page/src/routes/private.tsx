import { useState } from 'react';
import { createServerFn } from '@tanstack/react-start';
import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { OverallStatus } from '@/components/overall-status';
import { MonitorList, type MonitorKindFilter } from '@/components/monitor-list';
import { MaintenanceAlerts } from '@/components/maintenance/alerts';
import { AnnouncementBanner } from '@/components/announcements/announcement-banner';
import { PAGE_CONTAINER_CLASSES } from '@/lib/constants';
import { snapshotQuery, uiPrefsQuery, loadQuery } from '@/lib/query/monitors.queries';
import { useNow } from '@/lib/hooks/use-now';
import { usePageHydrated } from '@/lib/hooks/use-page-hydration';

const readPreferences = createServerFn({ method: 'GET' }).handler(async () => {
  const { readNotificationPreferences } = await import('@/lib/notification-preferences.server');
  return readNotificationPreferences();
});

const savePreferences = createServerFn({ method: 'POST' })
  .inputValidator((data: { emailEnabled: boolean }) => {
    if (typeof data?.emailEnabled !== 'boolean') throw new Error('Invalid preferences');
    return { emailEnabled: data.emailEnabled };
  })
  .handler(async ({ data }) => {
    const { saveNotificationPreferences } = await import('@/lib/notification-preferences.server');
    await saveNotificationPreferences(data);
  });

function NotificationSettings() {
  const [preferences, setPreferences] = useState<{ email: string; emailEnabled: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function load() {
    setBusy(true);
    setMessage('');
    try {
      setPreferences(await readPreferences());
    } catch {
      setMessage('Sign in with an authorized Google account to manage notifications.');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!preferences) return;
    setBusy(true);
    setMessage('');
    try {
      await savePreferences({ data: { emailEnabled: preferences.emailEnabled } });
      setMessage('Preferences saved.');
    } catch {
      setMessage('Unable to save preferences.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="rounded-lg border border-border p-4">
      <h2 className="font-semibold">Notification settings</h2>
      {preferences ? (
        <div className="mt-3 space-y-3">
          <p className="text-sm">{preferences.email}</p>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={preferences.emailEnabled} disabled={busy}
              onChange={(event) => setPreferences({ ...preferences, emailEnabled: event.target.checked })} />
            Email notifications
          </label>
          <p className="text-sm text-muted-foreground">Delivery is not yet available.</p>
          <button type="button" disabled={busy} onClick={() => void save()}>Save preferences</button>
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => void load()}>Open settings</button>
      )}
      <p role="status" className="text-sm">{message}</p>
    </section>
  );
}

interface IndexSearch {
  kind?: MonitorKindFilter;
}

export const Route = createFileRoute('/private')({
  beforeLoad: ({ context }) => {
    if (context.session.viewer === 'visitor') throw redirect({ to: '/login' });
  },
  validateSearch: (search): IndexSearch => ({
    kind: search.kind === 'web' || search.kind === 'jobs' ? search.kind : undefined,
  }),
  loader: async ({ context }) => {
    await loadQuery(context.queryClient, snapshotQuery(context.session.viewer));
  },
  component: DashboardPage,
});

function DashboardPage() {
  usePageHydrated();
  const { kind } = Route.useSearch();
  const navigate = Route.useNavigate();
  const audience = Route.useRouteContext().session.viewer;
  const {
    data: { monitors, groups, state, maintenances, announcements },
  } = useSuspenseQuery(snapshotQuery(audience));
  const { data: uiPrefs } = useSuspenseQuery(uiPrefsQuery());
  const nowMs = useNow({ serverTime: (state?.lastUpdate ?? 0) * 1000 });

  // State is null when the hub view cannot be fetched.
  if (!state) {
    return (
      <div className={PAGE_CONTAINER_CLASSES}>
        <div className="rounded-lg border border-border bg-muted p-8 text-center">
          <h2 className="text-lg font-medium text-foreground">No monitoring data available yet</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            The monitoring worker hasn't run yet, or the KV store is not configured.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={PAGE_CONTAINER_CLASSES}>
      <div className="space-y-3">
        <NotificationSettings />
        <OverallStatus monitors={monitors} state={state} maintenances={maintenances} />

        <AnnouncementBanner announcements={announcements} nowMs={nowMs} />

        <MaintenanceAlerts
          maintenances={maintenances}
          monitors={monitors}
          nowMs={state.lastUpdate * 1000}
        />

        <section>
          <h2 className="mb-3 text-base font-semibold text-foreground">Private dashboard</h2>
          <MonitorList
            monitors={monitors}
            state={state}
            maintenances={maintenances}
            nowMs={nowMs}
            groups={groups}
            uiPrefs={uiPrefs}
            operator={audience === 'operator'}
            kind={kind}
            onKindChange={(value) =>
              void navigate({ search: (prev) => ({ ...prev, kind: value }) })
            }
          />
        </section>
      </div>
    </div>
  );
}
