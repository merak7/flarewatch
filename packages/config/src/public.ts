import type { PageConfig } from '@flarewatch/shared';

export const pageConfig: PageConfig = {
  title: 'FlareWatch',
  links: [
    { label: 'GitHub', link: 'https://github.com/saminnet/flarewatch' },
    { label: 'Cloudflare', link: 'https://www.cloudflare.com/' },
  ],
  group: {
    Websites: ['Main_Portal', 'Work_Portal', 'Online_Portal', 'Mail_Server'],
    APIs: ['demo_cloudflare_trace'],
    'Status Feeds': ['Main_Portal', 'Work_Portal', 'Online_Portal', 'Mail_Server'],
  },
};
