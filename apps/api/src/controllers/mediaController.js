import { classifyMedia } from '../services/mediaSignatures.js';
import { uploadStream } from '../services/cloudinary.js';
import { createApiResponse } from '@virexo/shared';
import { BadRequestError } from '../utils/errors.js';

export async function uploadMedia(req, res, next) {
  try {
    if (!req.file) {
      throw new BadRequestError('No file uploaded');
    }

    const { mimetype, originalname, size, buffer } = req.file;
    const format = classifyMedia(buffer, mimetype);
    if (!format) throw new BadRequestError('File content does not match its declared type.', 'MEDIA_CONTENT_MISMATCH');
    const { resourceType, attachmentType } = format;

    const result = await uploadStream(buffer, resourceType);

    const attachment = {
      url: result.secure_url,
      publicId: result.public_id,
      type: attachmentType,
      filename: originalname,
      size: size,
    };

    if (result.duration) {
      attachment.duration = result.duration;
    }
    if (result.width) {
      attachment.width = result.width;
    }
    if (result.height) {
      attachment.height = result.height;
    }

    res.status(201).json(createApiResponse(true, { attachment }));
  } catch (error) {
    next(error);
  }
}
