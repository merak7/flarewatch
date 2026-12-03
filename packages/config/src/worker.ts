import type { WorkerConfig } from '@flarewatch/shared';

export const workerConfig: WorkerConfig = {
  /**
   * Safe-default demo monitors, so a fresh fork/template deploy shows a
   * working status page without any secrets. Replace with your own services
   * before relying on FlareWatch for real monitoring.
   */
  monitors: [
    {
      id: 'Main_Portal',
      name: 'Main Portal',
      method: 'GET',
      target: 'https://kyivcnap.gov.ua',
      expectedCodes: [200],
      timeout: 15000,
      link: 'https://kyivcnap.gov.ua',
    },
    {
      id: 'Work_Portal',
      name: 'Work Portal',
      method: 'GET',
      target: 'https://i.kyivcnap.gov.ua',
      expectedCodes: [200],
      timeout: 15000,
      link: 'https://i.kyivcnap.gov.ua',
    },
    {
      id: 'Online_Portal',
      name: 'Online Portal',
      method: 'GET',
      target: 'https://online.kyivcnap.gov.ua',
      expectedCodes: [200],
      timeout: 15000,
      link: 'https://online.kyivcnap.gov.ua',
    },
    {
      id: 'Mail_Server',
      name: 'Mail Server',
      method: 'GET',
      target: 'https://mail.kyivcnap.gov.ua',
      expectedCodes: [200],
      timeout: 15000,
      link: 'https://mail.kyivcnap.gov.ua',
    },
    {
      id: 'demo_cloudflare_trace',
      name: 'Cloudflare Trace',
      method: 'GET',
      target: 'https://cloudflare.com/cdn-cgi/trace',
      expectedCodes: [200],
      responseKeyword: 'colo=',
      timeout: 10000,
      link: false,
    },
  ],
};
