import multer from 'multer';
import { isAllowedMimeType } from '../services/mediaSignatures.js';
import { BadRequestError } from '../utils/errors.js';

const storage = multer.memoryStorage();

// Max file size 10MB
const MAX_FILE_SIZE = 10 * 1024 * 1024;

const fileFilter = (req, file, cb) => {
  if (isAllowedMimeType(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new BadRequestError('Unsupported file type', 'UNSUPPORTED_MEDIA_TYPE'), false);
  }
};

export const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: 1,
    fields: 0,
  },
  fileFilter,
});
