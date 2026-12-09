import path from 'node:path';

const ascii = (buffer, start, expected) =>
  buffer.subarray(start, start + expected.length).equals(Buffer.from(expected, 'ascii'));

export const mediaTypes = {
  'image/jpeg': ['image','image', b => b.length > 3 && b[0] === 255 && b[1] === 216 && b[2] === 255],
  'image/png': ['image','image', b => b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))],
  'image/gif': ['image','image', b => ascii(b,0,'GIF87a') || ascii(b,0,'GIF89a')],
  'image/webp': ['image','image', b => ascii(b,0,'RIFF') && ascii(b,8,'WEBP')],
  'video/mp4': ['video','video', b => b.length >= 12 && ascii(b,4,'ftyp')],
  'video/webm': ['video','video', b => b.subarray(0,4).equals(Buffer.from([26,69,223,163]))],
  'audio/webm': ['audio','video', b => b.subarray(0,4).equals(Buffer.from([26,69,223,163]))],
  'audio/mpeg': ['audio','video', b => ascii(b,0,'ID3') || (b.length >= 3 && b[0] === 255 && (b[1] & 224) === 224)],
  'audio/wav': ['audio','video', b => ascii(b,0,'RIFF') && ascii(b,8,'WAVE')],
  'audio/ogg': ['audio','video', b => ascii(b,0,'OggS')],
  'application/pdf': ['document','image', b => ascii(b,0,'%PDF-')],
};
export function identifyUpload(mimetype, buffer) {
  const type = Object.hasOwn(mediaTypes,mimetype) ? mediaTypes[mimetype] : null;
  if (!type || !Buffer.isBuffer(buffer) || !type[2](buffer)) return null;
  return { type: type[0], resourceType: type[1] };
}
export function normalizeFilename(filename) {
  return path.posix.basename(String(filename).replaceAll('\\','/')).replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0, 180) || 'attachment';
}
