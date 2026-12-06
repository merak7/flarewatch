import { createFileRoute, redirect } from '@tanstack/react-router';
import { IconLock } from '@tabler/icons-react';
import { SignInForm } from '@/components/sign-in-form';
import { EmptyState } from '@/components/ui/empty-state';
import { PAGE_CONTAINER_CLASSES } from '@/lib/constants';
import { usePageHydrated } from '@/lib/hooks/use-page-hydration';

type LoginSearch = { error?: string; next?: '/private' | '/private/settings' };

export const Route = createFileRoute('/login')({
  validateSearch: (search): LoginSearch => ({
    ...(typeof search.error === 'string' && { error: search.error }),
    ...((search.next === '/private' || search.next === '/private/settings') && {
      next: search.next,
    }),
  }),
  beforeLoad: ({ context, search }) => {
    if (search.next) {
      if (!context.session.googleAccess) return;
      if (search.next === '/private/settings') throw redirect({ to: '/private/settings' });
      throw redirect({ to: '/private' });
    } else if (context.session.viewer !== 'visitor') {
      throw redirect({ to: '/' });
    }
  },
  component: LoginPage,
});

function LoginPage() {
  usePageHydrated();
  const { session } = Route.useRouteContext();
  const { error, next } = Route.useSearch();

  if (!session.canSignIn) {
    return (
      <div className={PAGE_CONTAINER_CLASSES}>
        <EmptyState
          icon={IconLock}
          title={session.privateOnly ? 'This status page is private' : 'Sign-in is not set up'}
          description="Add a sign-in provider in packages/config/src/access.ts, or set FLAREWATCH_ADMIN_BASIC_AUTH on the status page worker."
        />
      </div>
    );
  }

  return (
    <SignInForm
      privateOnly={session.privateOnly}
      passwordSignIn={!next && session.passwordSignIn}
      providers={next ? session.providers.filter(({ id }) => id === 'google') : session.providers}
      next={next}
      error={error}
    />
  );
}
