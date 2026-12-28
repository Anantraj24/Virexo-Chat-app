import { assertDisposableDatabase } from '../apps/api/src/__tests__/disposableDatabase.js';

const localOnly = {
  NODE_ENV: 'test',
  CLIENT_URL: 'http://localhost:5173,http://127.0.0.1:5173',
  VITE_API_URL: 'http://127.0.0.1:5000',
  JWT_ACCESS_SECRET: '',
  JWT_REFRESH_SECRET: '',
  EMAIL_PROVIDER: 'console',
  EMAIL_OTP_ENABLED: 'false',
  EMAIL_OTP_SECRET: '',
  EMAIL_FROM_ADDRESS: 'noreply@example.test',
  BREVO_API_KEY: '',
  GOOGLE_SIGN_IN_ENABLED: 'false',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_APPLICATION_CREDENTIALS: '',
  PRIVATE_MEDIA_CLOUD_ENABLED: 'false',
  PRIVATE_MEDIA_LOCAL_ENABLED: 'false',
  VITE_PRIVATE_MEDIA_LOCAL: 'false',
  CLOUDINARY_URL: '',
  CLOUDINARY_CLOUD_NAME: '',
  CLOUDINARY_API_KEY: '',
  CLOUDINARY_API_SECRET: '',
  REDIS_URL: '',
  SOCKET_REDIS_URL: '',
  DIRECT_CALLS_ENABLED: 'false',
  PUSH_DEVICE_REGISTRATION_ENABLED: 'false',
  PUSH_REGISTRY_KEY: '',
  CALL_TURN_URLS: '',
  CALL_TURN_SECRET: '',
  VITE_DIRECT_CALLS_ENABLED: 'false',
  COMMUNITIES_ENABLED: 'false',
  VITE_COMMUNITIES_ENABLED: 'false',
  GROUP_INVITES_ENABLED: 'false',
  VITE_GROUP_INVITES_ENABLED: 'false',
  DRAFT_SYNC_ENABLED: 'false',
  VITE_DRAFT_SYNC_ENABLED: 'false',
  SAVED_MESSAGES_ENABLED: 'false',
  VITE_SAVED_MESSAGES_ENABLED: 'false',
  VITE_ANONYMOUS_OFFLINE_SHELL: 'false',
  VITE_PRIVATE_TEXT_HISTORY: 'false',
};

export function localVerificationEnv(source) {
  assertDisposableDatabase({ nodeEnv: 'test', databaseUrl: source.DATABASE_URL });
  return { ...source, ...localOnly };
}
