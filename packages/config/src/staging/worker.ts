import type { WorkerConfig } from '@flarewatch/shared';

export const workerConfig: WorkerConfig = {
  monitors: [
    {
      id: 'staging_heartbeat',
      name: 'Staging heartbeat',
      method: 'HEARTBEAT',
      periodSeconds: 120,
      graceSeconds: 60,
    },
  ],
};
