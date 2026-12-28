const at = (bytes, offset, value) =>
  bytes.length >= offset + value.length
  && bytes.subarray(offset, offset + value.length).equals(Buffer.from(value, 'latin1'));

const webm = (bytes) => at(bytes, 0, '\x1a\x45\xdf\xa3')
  && bytes.subarray(4, 4096).includes(Buffer.from('\x42\x82\x84webm', 'latin1'));
const riff = (kind) => (bytes) => at(bytes, 0, 'RIFF') && at(bytes, 8, kind);

function mp4(bytes) {
  if (!at(bytes, 4, 'ftyp') || bytes.length < 16) return false;
  const end = bytes.readUInt32BE(0);
  if (end < 16 || end > bytes.length || end % 4) return false;
  const videoBrands = new Set(['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'dash', 'M4V ', 'MSNV']);
  for (let offset = 8; offset < Math.min(end, 256); offset += 4) {
    if (offset !== 12 && videoBrands.has(bytes.toString('latin1', offset, offset + 4))) return true;
  }
  return false;
}

function mp3(bytes) {
  let offset = 0;
  if (at(bytes, 0, 'ID3')) {
    if (bytes.length < 10 || bytes[3] < 2 || bytes[3] > 4 || bytes.subarray(6, 10).some((byte) => byte > 127)) return false;
    offset = 10;
    for (let i = 6; i < 10; i++) offset += bytes[i] << (7 * (9 - i));
    if (bytes[3] === 4 && (bytes[5] & 0x10)) offset += 10;
  }
  if (bytes.length < offset + 4) return false;
  const header = bytes[offset + 1];
  const details = bytes[offset + 2];
  const bitRate = details >>> 4;
  return bytes[offset] === 0xff && (header & 0xe0) === 0xe0 && (header & 0x18) !== 0x08
    && (header & 0x06) === 0x02 && bitRate > 0 && bitRate < 15 && (details & 0x0c) !== 0x0c;
}

const mediaFormats = new Map([
  ['image/jpeg', ['image', 'image', (bytes) => at(bytes, 0, '\xff\xd8\xff')]],
  ['image/png', ['image', 'image', (bytes) => at(bytes, 0, '\x89PNG\r\n\x1a\n') && at(bytes, 12, 'IHDR')]],
  ['image/gif', ['image', 'image', (bytes) => at(bytes, 0, 'GIF87a') || at(bytes, 0, 'GIF89a')]],
  ['image/webp', ['image', 'image', riff('WEBP')]],
  ['video/mp4', ['video', 'video', mp4]],
  ['video/webm', ['video', 'video', webm]],
  ['audio/mpeg', ['video', 'audio', mp3]],
  ['audio/wav', ['video', 'audio', riff('WAVE')]],
  ['audio/webm', ['video', 'audio', webm]],
  ['audio/ogg', ['video', 'audio', (bytes) => at(bytes, 0, 'OggS')
    && ['OpusHead', '\x01vorbis', 'Speex   '].some((tag) => bytes.subarray(27, 1024).includes(Buffer.from(tag, 'latin1')))]],
  ['application/pdf', ['image', 'document', (bytes) => /^%PDF-(1\.[0-7]|2\.0)(\r|\n)/.test(bytes.toString('latin1', 0, 12))]],
]);

export const isAllowedMimeType = (mimeType) => mediaFormats.has(mimeType);

export function classifyMedia(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer)) return null;
  const format = mediaFormats.get(mimeType);
  if (!format || !format[2](buffer)) return null;
  const [resourceType, attachmentType] = format;
  return { resourceType, attachmentType };
}
