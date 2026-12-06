#!/usr/bin/env bash
set -euo pipefail

# Run in the staging checkout. These are separate Worker names, bindings and data.
cat > services/worker/wrangler-staging.toml <<'TOML'
name = "flarewatch-worker-staging-pr1"
main = "src/index.ts"
compatibility_date = "2026-09-30"
workers_dev = false
preview_urls = false

[observability.logs]
enabled = true
invocation_logs = false

[[durable_objects.bindings]]
name = "MONITOR_HUB"
class_name = "MonitorHub"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["MonitorHub"]

[triggers]
crons = ["* * * * *"]

[vars]
PUBLIC_ORIGIN = "https://flarewatch-staging-pr1.mail4b747.workers.dev"

[[ratelimits]]
name = "HEARTBEAT_RATE_LIMIT"
namespace_id = "2111"
simple = { limit = 30, period = 60 }

[[send_email]]
name = "PERSONAL_EMAIL"
TOML

cp packages/config/src/staging/worker.ts packages/config/src/worker.ts
cp packages/config/src/staging/public.ts packages/config/src/public.ts

node --input-type=module <<'NODE'
import { writeFileSync } from 'node:fs';
const id = process.env.STAGING_KV_ID;
if (!id || !/^[a-f0-9]{32}$/i.test(id)) throw new Error('Missing staging KV namespace ID');
const config = {
  name: 'flarewatch-staging-pr1',
  main: '@tanstack/react-start/server-entry',
  compatibility_date: '2026-09-30',
  compatibility_flags: ['nodejs_compat'],
  workers_dev: true,
  preview_urls: false,
  observability: { logs: { enabled: true, invocation_logs: false } },
  kv_namespaces: [{ binding: 'FLAREWATCH_STATE', id }],
  services: [{ binding: 'MONITOR_WORKER', service: 'flarewatch-worker-staging-pr1' }],
  ratelimits: [
    { name: 'LOGIN_RATE_LIMIT', namespace_id: '2112', simple: { limit: 5, period: 60 } },
  ],
};
writeFileSync('apps/status-page/wrangler.jsonc', JSON.stringify(config, null, 2) + '\n');
NODE
