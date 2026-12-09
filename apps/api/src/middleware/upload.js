import multer from 'multer';
import { BadRequestError, AppError } from '../utils/errors.js';
import { mediaTypes } from '../services/chatFileTypes.js';

const parse = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 2 },
  fileFilter: (_req, file, cb) => {
    if (Object.hasOwn(mediaTypes, file.mimetype)) cb(null, true);
    else cb(new BadRequestError('Choose a supported image, audio, video, or PDF'), false);
  },
}).single('file');

// Bound upload buffers per process, including while awaiting the storage provider.
let activeUploads = 0;
export function receiveUpload(req, res, next) {
  if (activeUploads >= 12) return next(new AppError('File uploads are busy. Try again in a moment.', 503, 'UPLOAD_BUSY'));
  activeUploads += 1;
  const release = () => {
    res.off('finish', release);
    res.off('close', release);
    activeUploads -= 1;
  };
  res.once('finish', release);
  res.once('close', release);
  parse(req, res, (error) => {
    if (error?.code === 'LIMIT_FILE_SIZE') return next(new AppError('Files must be 10 MB or smaller', 413, 'FILE_TOO_LARGE'));
    if (error instanceof multer.MulterError) return next(new BadRequestError('Upload one file at a time', 'INVALID_UPLOAD'));
    return next(error);
  });
}
