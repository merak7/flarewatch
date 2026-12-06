import type { PageConfig } from '@flarewatch/shared';

export const pageConfig: PageConfig = {
  title: 'FlareWatch',
  links: [
    { label: 'GitHub', link: 'https://github.com/saminnet/flarewatch' },
    { label: 'Cloudflare', link: 'https://www.cloudflare.com/' },
  ],
  group: {
    Worldwide: ['Main_Portal', 'Mail_Server'],
    Ukraine: ['Main_Portal_UA', 'Work_Portal_UA', 'Personal_Portal_UA'],
  },
};
