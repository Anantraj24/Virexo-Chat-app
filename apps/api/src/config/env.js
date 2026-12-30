import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const env = {
  PORT: process.env.PORT || '5000',
  NODE_ENV: process.env.NODE_ENV || 'development',
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:5173',
  DATABASE_URL: process.env.DATABASE_URL,
  REDIS_URL: process.env.REDIS_URL || '',
  SOCKET_REDIS_URL: process.env.SOCKET_REDIS_URL || '',
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/virexo',
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || 'development_access_token_secret_32chars_min',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || 'development_refresh_token_secret_32chars_min',
  EMAIL_PROVIDER: process.env.EMAIL_PROVIDER || 'console',
  ACCOUNT_CLOSURE_ENABLED: process.env.ACCOUNT_CLOSURE_ENABLED === 'true',
  SAVED_MESSAGES_ENABLED: process.env.SAVED_MESSAGES_ENABLED === 'true',
  CALL_TURN_URLS: process.env.CALL_TURN_URLS || '',
  CALL_TURN_SECRET: process.env.CALL_TURN_SECRET || '',
  WEB_PUSH_WAKE_QUEUE_ENABLED: process.env.WEB_PUSH_WAKE_QUEUE_ENABLED === 'true',
  WEB_PUSH_REGISTRATION_ENABLED: process.env.WEB_PUSH_REGISTRATION_ENABLED === 'true',
  WEB_PUSH_REGISTRY_KEY: process.env.WEB_PUSH_REGISTRY_KEY || '',
  WEB_PUSH_VAPID_PUBLIC_KEY: process.env.WEB_PUSH_VAPID_PUBLIC_KEY || '',
  PUSH_DEVICE_REGISTRATION_ENABLED: process.env.PUSH_DEVICE_REGISTRATION_ENABLED === 'true',
  PUSH_WAKE_QUEUE_ENABLED: process.env.PUSH_WAKE_QUEUE_ENABLED === 'true',
  CALL_PUSH_WAKE_ENABLED: process.env.CALL_PUSH_WAKE_ENABLED === 'true',
  PUSH_REGISTRY_KEY: process.env.PUSH_REGISTRY_KEY || '',
  DIRECT_CALLS_ENABLED: process.env.DIRECT_CALLS_ENABLED === 'true',
  COMMUNITIES_ENABLED: process.env.COMMUNITIES_ENABLED === 'true',
  GROUP_INVITES_ENABLED: process.env.GROUP_INVITES_ENABLED === 'true',
  DRAFT_SYNC_ENABLED: process.env.DRAFT_SYNC_ENABLED === 'true',
  PRIVATE_MEDIA_CLOUD_ENABLED: process.env.PRIVATE_MEDIA_CLOUD_ENABLED === 'true',
  PRIVATE_MEDIA_LOCAL_ENABLED: process.env.PRIVATE_MEDIA_LOCAL_ENABLED === 'true',
  GOOGLE_SIGN_IN_ENABLED: process.env.GOOGLE_SIGN_IN_ENABLED === 'true',
  GOOGLE_ANDROID_SIGN_IN_ENABLED: process.env.GOOGLE_ANDROID_SIGN_IN_ENABLED === 'true',
  GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID || '',
  EMAIL_OTP_ENABLED: process.env.EMAIL_OTP_ENABLED === 'true',
  EMAIL_OTP_SECRET: process.env.EMAIL_OTP_SECRET || '',
  BREVO_API_KEY: process.env.BREVO_API_KEY || '',
  EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME || 'Virexo',
  EMAIL_FROM_ADDRESS: process.env.EMAIL_FROM_ADDRESS || 'noreply@virexo.app',
  CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME || '',
  CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY || '',
  CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET || '',
  isProduction: process.env.NODE_ENV === 'production',
  isTest: process.env.NODE_ENV === 'test',
  isDevelopment: process.env.NODE_ENV === 'development' || !process.env.NODE_ENV,
};

export function validateEnv() {
  for (const key of ['REDIS_URL', 'SOCKET_REDIS_URL']) {
    if (!env[key]) continue;
    let valid = false;
    try {
      const redisUrl = new URL(env[key]);
      valid = ['redis:', 'rediss:'].includes(redisUrl.protocol) && Boolean(redisUrl.hostname);
    } catch {
      // Do not expose credentials in a malformed URL.
    }
    if (!valid) throw new Error(`[Env Check Failed] ${key} must be a redis:// or rediss:// connection URL`);
  }
  if (env.PRIVATE_MEDIA_CLOUD_ENABLED &&
      (!env.CLOUDINARY_CLOUD_NAME || !env.CLOUDINARY_API_KEY || !env.CLOUDINARY_API_SECRET)) {
    throw new Error('[Env Check Failed] Private cloud media requires Cloudinary credentials');
  }
  if ((env.GOOGLE_SIGN_IN_ENABLED || env.GOOGLE_ANDROID_SIGN_IN_ENABLED) &&
      !/^\d{1,30}-[a-z0-9_-]{8,128}\.apps\.googleusercontent\.com$/i.test(env.GOOGLE_CLIENT_ID)) {
    throw new Error('[Env Check Failed] Google sign-in requires a Google OAuth client ID');
  }
  const requiredInProd = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'CLIENT_URL'];
  if (env.isProduction) {
    const missing = requiredInProd.filter((key) => !process.env[key]);
    if (missing.length > 0) {
      throw new Error(`[Env Check Failed] Missing required production environment variables: ${missing.join(', ')}`);
    }
    if (env.EMAIL_PROVIDER === 'brevo' && !env.BREVO_API_KEY) {
      throw new Error('[Env Check Failed] BREVO_API_KEY is required when EMAIL_PROVIDER=brevo');
    }
  }
}

export function getAllowedOrigins() {
  const origins = (env.CLIENT_URL || '')
    .split(',')
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter(Boolean);
  return origins.length > 0 ? origins : ['http://localhost:5173'];
}
