import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { localVerificationEnv } from './verification-env.mjs';

Object.assign(process.env, localVerificationEnv(process.env), {
  PUSH_DEVICE_REGISTRATION_ENABLED: 'true',
  PUSH_REGISTRY_KEY: randomBytes(32).toString('base64'),
});
const [{ default: app }, { initSocketServer }, { default: prisma }] = await Promise.all([
  import('../apps/api/src/app.js'),
  import('../apps/api/src/socket/socketServer.js'),
  import('../apps/api/src/config/prisma.js'),
]);
const server = http.createServer(app);
const io = initSocketServer(server);

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, payload, accessToken) => {
    const response = await globalThis.fetch(`${origin}/api/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify(payload),
      signal: globalThis.AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Synthetic API setup failed (${response.status} at ${path}).`);
    return (await response.json()).data;
  };

  const id = randomUUID().slice(0, 8);
  const password = `SyntheticTest-${randomUUID()}`;
  const create = (name) => {
    const username = `native_${name}_${id}`;
    return post('/auth/signup', { username, email: `${username}@example.test`, password });
  };
  const [owner, peer] = await Promise.all([create('owner'), create('peer')]);
  const { conversation } = await post('/conversations/direct', { recipientId: peer.user.id }, owner.accessToken);
  const args = ['--no-daemon', '--rerun-tasks', ':transport:test'];
  if (process.env.VIREXO_GRADLE_OFFLINE === 'true') args.unshift('--offline');
  const windows = process.platform === 'win32';
  const gradle = spawn(windows ? 'cmd.exe' : './gradlew', windows ? ['/d', '/c', 'gradlew.bat', ...args] : args, {
    cwd: fileURLToPath(new URL('../apps/android/', import.meta.url)),
    env: {
      ...process.env,
      VIREXO_ANDROID_TEST_ORIGIN: origin,
      VIREXO_ANDROID_TEST_PUSH: 'true',
      VIREXO_ANDROID_TEST_USER: owner.user.username,
      VIREXO_ANDROID_TEST_PASSWORD: password,
      VIREXO_ANDROID_TEST_ROOM_ID: conversation.id,
    },
    stdio: 'inherit',
  });
  const [code] = await once(gradle, 'exit');
  if (code !== 0) process.exitCode = code ?? 1;
} finally {
  await io.close();
  await prisma.$disconnect();
}
