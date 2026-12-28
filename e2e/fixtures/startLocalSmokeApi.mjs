import http from 'node:http';
import process from 'node:process';
import { assertDisposableDatabase } from '../../apps/api/src/__tests__/disposableDatabase.js';

assertDisposableDatabase({ nodeEnv: process.env.NODE_ENV, databaseUrl: process.env.DATABASE_URL });
Object.assign(process.env, {
  EMAIL_PROVIDER: 'console',
  BREVO_API_KEY: '',
  CLOUDINARY_CLOUD_NAME: '',
  CLOUDINARY_API_KEY: '',
  CLOUDINARY_API_SECRET: '',
  PRIVATE_MEDIA_LOCAL_ENABLED: process.env.VIREXO_SMOKE_PRIVATE_MEDIA === 'true' ? 'true' : 'false',
  PRIVATE_MEDIA_CLOUD_ENABLED: 'false',
  GOOGLE_SIGN_IN_ENABLED: 'false',
  EMAIL_OTP_ENABLED: 'false',
  REDIS_URL: '',
  SOCKET_REDIS_URL: '',
});

const [{ default: app }, { initSocketServer }] = await Promise.all([
  import('../../apps/api/src/app.js'),
  import('../../apps/api/src/socket/socketServer.js'),
]);
const server = http.createServer(app);
initSocketServer(server);
const port = process.env.VIREXO_SMOKE_API_PORT === '5589' ? 5589 : 5000;
server.listen(port, '127.0.0.1');
