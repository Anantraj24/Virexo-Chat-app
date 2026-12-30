import process from 'node:process';
import console from 'node:console';
import { env } from '../src/config/env.js';
import prisma from '../src/config/prisma.js';
import { drainBrowserWakes } from '../src/services/push/pushWakeQueue.js';
import { drainCallWakes } from '../src/services/push/callWakeQueue.js';
import { parseRegistryKey } from '../src/services/push/sealedRegistration.js';
import { createWebPushTransport } from '../src/services/push/webPushTransport.js';

const key = parseRegistryKey(env.WEB_PUSH_REGISTRY_KEY);
const approved = process.argv.slice(2).join(' ') === '--deliver'
  && env.WEB_PUSH_REGISTRATION_ENABLED && env.WEB_PUSH_WAKE_QUEUE_ENABLED
  && process.env.WEB_PUSH_DELIVERY_ENABLED === 'true' && !env.isTest && key;

if (!approved) {
  console.error('Browser push dispatch is disabled. Use approved staging and the documented opt-in flags.');
  process.exitCode = 1;
} else {
  try {
    const transport = createWebPushTransport({
      subject: process.env.WEB_PUSH_VAPID_SUBJECT,
      publicKey: env.WEB_PUSH_VAPID_PUBLIC_KEY,
      privateKey: process.env.WEB_PUSH_VAPID_PRIVATE_KEY,
    });
    console.log(JSON.stringify({ calls: await drainCallWakes('browser', prisma, { transport, key }), messages: await drainBrowserWakes(prisma, { transport, key }) }));
  } catch {
    console.error('Browser push dispatch did not finish. Check staging configuration and database connectivity.');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
