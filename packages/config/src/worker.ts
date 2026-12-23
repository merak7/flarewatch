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
      link: 'false',
    },
    {
      id: 'Mail_Server',
      name: 'Mail Server Ping',
      method: 'TCP_PING',
      // FlareWatch requires host:port for this method. Globalping ignores the port in ICMP mode.
      target: 'mail.kyivcnap.gov.ua:25',
      pingProtocol: 'icmp',
      checkProxy: 'globalping://',
      checkEveryMinutes: 5,
      timeout: 15000,
      link: false,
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
