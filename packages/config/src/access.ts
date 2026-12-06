import type { AccessConfig } from '@flarewatch/shared';

// Server only: the status page reads this when someone signs in. See
// access.example.ts and docs/status-page.md#sign-in.
export const accessConfig: AccessConfig = {
  providers: [
    {
      id: 'google',
      name: 'Google',
      issuer: 'https://accounts.google.com',
      clientId: '389498761912-sfe0mnndb0po8rnjjak2jb0mk7oqeaec.apps.googleusercontent.com',
    },
  ],
};
