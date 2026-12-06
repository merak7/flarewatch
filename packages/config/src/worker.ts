import type { PullMonitor, WorkerConfig } from '@flarewatch/shared';

const ukraineCheck = {
  method: 'GET',
  checkProxy: 'globalping://?country=UA',
  checkEveryMinutes: 5,
  expectedCodes: [200],
  timeout: 15000,
  hidePublicDetails: true,
} satisfies Omit<PullMonitor, 'id' | 'name' | 'target'>;

export const workerConfig: WorkerConfig = {
  monitors: [
    {
      id: 'Main_Portal',
      name: 'Main portal',
      method: 'GET',
      target: 'https://kyivcnap.gov.ua',
      expectedCodes: [200],
      timeout: 15000,
      hidePublicDetails: true,
    },
    {
      id: 'Mail_Server',
      name: 'mail server',
      method: 'GET',
      target: 'https://mail.kyivcnap.gov.ua',
      expectedCodes: [200],
      timeout: 15000,
      hidePublicDetails: true,
      link: false,
    },
    {
      ...ukraineCheck,
      id: 'Main_Portal_UA',
      name: 'Main portal - UA',
      target: 'https://kyivcnap.gov.ua',
      link: false,
    },
    {
      ...ukraineCheck,
      id: 'Work_Portal_UA',
      name: 'Work portal - UA',
      target: 'https://i.kyivcnap.gov.ua',
    },
    {
      ...ukraineCheck,
      id: 'Personal_Portal_UA',
      name: 'Personal portal - UA',
      target: 'https://online.kyivcnap.gov.ua',
    },
  ],
};
