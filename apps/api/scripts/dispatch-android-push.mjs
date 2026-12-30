import process from 'node:process';
import console from 'node:console';
import { GoogleAuth } from 'google-auth-library';
import { env } from '../src/config/env.js';
import prisma from '../src/config/prisma.js';
import { createFcmTransport } from '../src/services/push/fcmTransport.js';
import { drainPushWakes } from '../src/services/push/pushWakeQueue.js';
import { drainCallWakes } from '../src/services/push/callWakeQueue.js';
import { parseRegistryKey } from '../src/services/push/sealedRegistration.js';

const key = parseRegistryKey(env.PUSH_REGISTRY_KEY);
const approved = process.argv.slice(2).join(' ') === '--deliver'
  && env.PUSH_DEVICE_REGISTRATION_ENABLED && env.PUSH_WAKE_QUEUE_ENABLED
  && process.env.PUSH_DELIVERY_ENABLED === 'true' && !env.isTest && key;

if (!approved) {
  console.error('Android push dispatch is disabled. Use an approved staging project and the documented opt-in flags.');
  process.exitCode = 1;
} else {
  try {
    const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/firebase.messaging'] });
    const transport = createFcmTransport({
      projectId: process.env.PUSH_FCM_PROJECT_ID,
      getAccessToken: async () => (await (await auth.getClient()).getAccessToken()).token,
    });
    console.log(JSON.stringify({ calls: await drainCallWakes('android', prisma, { transport, key }), messages: await drainPushWakes(prisma, { transport, key }) }));
  } catch {
    console.error('Push dispatch did not finish. Check staging configuration and database connectivity.');
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
