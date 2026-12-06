import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, Link, redirect } from '@tanstack/react-router';
import { OverallStatus } from '@/components/overall-status';
import { MonitorList, type MonitorKindFilter } from '@/components/monitor-list';
import { MaintenanceAlerts } from '@/components/maintenance/alerts';
import { AnnouncementBanner } from '@/components/announcements/announcement-banner';
import { PAGE_CONTAINER_CLASSES } from '@/lib/constants';
import { snapshotQuery, uiPrefsQuery, loadQuery } from '@/lib/query/monitors.queries';
import { useNow } from '@/lib/hooks/use-now';
import { buttonVariants } from '@/components/ui/button-variants';
import { audienceOf } from '@/lib/session';
import { usePageHydrated } from '@/lib/hooks/use-page-hydration';

interface IndexSearch {
  kind?: MonitorKindFilter;
}

export const Route = createFileRoute('/private')({
  validateSearch: (search): IndexSearch => ({
    kind: search.kind === 'web' || search.kind === 'jobs' ? search.kind : undefined,
  }),
  loaderDeps: ({ search }) => ({ view: search.view }),
  beforeLoad: ({ context }) => {
    if (!context.session.googleAccess)
      throw redirect({ to: '/login', search: { next: '/private' } });
  },
  loader: async ({ context, deps }) => {
    await loadQuery(context.queryClient, snapshotQuery(audienceOf(context.session, deps.view)));
  },
  component: DashboardPage,
});

function DashboardPage() {
  usePageHydrated();
  const { kind, view } = Route.useSearch();
  const navigate = Route.useNavigate();
  const audience = audienceOf(Route.useRouteContext().session, view);
  const {
    data: { monitors, groups, state, maintenances, announcements },
  } = useSuspenseQuery(snapshotQuery(audience));
  const { data: uiPrefs } = useSuspenseQuery(uiPrefsQuery());
  const nowMs = useNow({ serverTime: (state?.lastUpdate ?? 0) * 1000 });

  const portalLinks = monitors.filter((monitor) => monitor.link);
  const header = (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Private dashboard</h1>
        <Link
          to="/private/settings"
          preload={false}
          className={buttonVariants({ variant: 'outline' })}
        >
          Notification settings
        </Link>
      </div>
      {portalLinks.length > 0 && (
        <nav aria-label="Portal links" className="flex flex-wrap gap-2">
          {portalLinks.map(({ id, name, link }) => (
            <a
              key={id}
              href={link}
              target="_blank"
              rel="noreferrer"
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              {name}
            </a>
          ))}
        </nav>
      )}
    </div>
  );

  // State is null when the hub view cannot be fetched.
  if (!state) {
    return (
      <div className={PAGE_CONTAINER_CLASSES}>
        {header}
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
        {header}
        <OverallStatus monitors={monitors} state={state} maintenances={maintenances} />

        <AnnouncementBanner announcements={announcements} nowMs={nowMs} />

        <MaintenanceAlerts
          maintenances={maintenances}
          monitors={monitors}
          nowMs={state.lastUpdate * 1000}
        />

        <section>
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
