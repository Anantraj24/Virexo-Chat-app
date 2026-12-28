import { createApiErrorResponse } from '@virexo/shared';
import { AppError } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

const internal = {
  status: 500,
  code: 'INTERNAL_SERVER_ERROR',
  message: 'An unexpected error occurred',
};

const bodyErrors = new Map([
  ['entity.parse.failed', { status: 400, code: 'INVALID_JSON', message: 'Request body is not valid JSON' }],
  ['entity.too.large', { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' }],
  ['encoding.unsupported', { status: 415, code: 'UNSUPPORTED_ENCODING', message: 'Request encoding is not supported' }],
  ['charset.unsupported', { status: 415, code: 'UNSUPPORTED_ENCODING', message: 'Request encoding is not supported' }],
]);

function classify(err) {
  if (err instanceof AppError && err.statusCode >= 400 && err.statusCode < 500) {
    return { status: err.statusCode, code: err.code, message: err.message, details: err.details };
  }
  if (err instanceof AppError && err.code === 'RATE_LIMIT_UNAVAILABLE') {
    return { status: 503, code: err.code, message: 'Temporarily unavailable. Please try again shortly.' };
  }
  if (err instanceof AppError && err.code === 'PRIVATE_STORAGE_UNAVAILABLE') {
    return { status: 503, code: err.code, message: 'Private storage is temporarily unavailable.' };
  }
  if (err instanceof AppError && err.code === 'PUSH_CONFIG_REQUIRED') {
    return { status: 503, code: err.code, message: 'Device registration is temporarily unavailable.' };
  }
  if (err instanceof AppError && err.code === 'CALL_RELAY_UNAVAILABLE') {
    return { status: 503, code: err.code, message: 'Call relay is temporarily unavailable.' };
  }
  const bodyError = bodyErrors.get(err?.type);
  if (bodyError) return bodyError;

  if (err?.name === 'PrismaClientKnownRequestError') {
    if (err.code === 'P2002') {
      return { status: 409, code: 'UNIQUE_CONSTRAINT_FAILED', message: 'A record with this value already exists.' };
    }
    if (err.code === 'P2025') {
      return { status: 404, code: 'NOT_FOUND', message: 'Record not found.' };
    }
    if (err.code === 'P2003') {
      return { status: 409, code: 'RELATED_RECORD_CONFLICT', message: 'A related record prevents this operation.' };
    }
    return internal;
  }
  if (err?.name === 'PrismaClientValidationError') {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Invalid data provided.' };
  }
  if (err?.name === 'MulterError' && err.code === 'LIMIT_FILE_SIZE') {
    return { status: 413, code: 'FILE_TOO_LARGE', message: 'Uploaded file is too large' };
  }
  if (err?.name === 'MulterError') {
    return { status: 400, code: 'INVALID_UPLOAD', message: 'Upload could not be read' };
  }
  return internal;
}

export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(new Error('Response interrupted'));

  const { status, code, message, details } = classify(err);
  if (status >= 500) {
    logger.error('HTTP request failed', { requestId: req.id, status, code });
  }
  return res.status(status).json(createApiErrorResponse({
    code, message, details, requestId: req.id,
  }));
}
