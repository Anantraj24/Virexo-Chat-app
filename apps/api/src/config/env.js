import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Deployment and CI variables win over local files. App-local settings win over root defaults.
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../../../../.env') });

export const env = {
  PORT: process.env.PORT || '5000',
  NODE_ENV: process.env.NODE_ENV || 'development',
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:5173,http://localhost:5000',
  DATABASE_URL: process.env.DATABASE_URL,
  DB_POOL_MAX: Number(process.env.DB_POOL_MAX || 10),
  REDIS_URL: process.env.REDIS_URL || '',
  TRUST_PROXY_HOPS: Number(process.env.TRUST_PROXY_HOPS || 0),
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || 'development_access_token_secret_32chars_min',
  JWT_REFRESH_SECRET: process.env.JWT_REFRESH_SECRET || 'development_refresh_token_secret_32chars_min',
  EMAIL_PROVIDER: process.env.EMAIL_PROVIDER || 'console',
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
  if (!Number.isInteger(env.DB_POOL_MAX) || env.DB_POOL_MAX < 1 || env.DB_POOL_MAX > 100) {
    throw new Error('DB_POOL_MAX must be an integer from 1 to 100');
  }
  if (!Number.isInteger(env.TRUST_PROXY_HOPS) || env.TRUST_PROXY_HOPS < 0 || env.TRUST_PROXY_HOPS > 4) {
    throw new Error('TRUST_PROXY_HOPS must be an integer from 0 to 4');
  }
  const requiredInProd = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'CLIENT_URL'];
  if (env.isProduction) {
    const missing = requiredInProd.filter((key) => !process.env[key]);
    if (missing.length > 0) {
      throw new Error(`[Env Check Failed] Missing required production environment variables: ${missing.join(', ')}`);
    }
    if (env.JWT_ACCESS_SECRET.length < 32 || env.JWT_REFRESH_SECRET.length < 32 || env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET || [env.JWT_ACCESS_SECRET, env.JWT_REFRESH_SECRET].some((value) => /^(development_|your_)/u.test(value))) {
      throw new Error('Configure two independent JWT secrets of at least 32 characters');
    }
    if (!getAllowedOrigins().every((origin) => { try { const url = new URL(origin); return url.protocol === 'https:' && url.origin === origin; } catch { return false; } })) {
      throw new Error('CLIENT_URL must contain exact HTTPS origins in production');
    }
    if (env.EMAIL_PROVIDER !== 'brevo' || !env.BREVO_API_KEY || !process.env.EMAIL_FROM_ADDRESS) {
      throw new Error('Production requires Brevo credentials and a verified EMAIL_FROM_ADDRESS');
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
