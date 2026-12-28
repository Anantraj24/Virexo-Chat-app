import { Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { createPrivateCloudStorage } from '../services/privateCloudStorage.js';

const key = 'virexo_private/f4702132-2952-4fda-881d-80b3cdb12a19';
const descriptor = { key, resourceType: 'image', format: 'png', bytes: 3 };
const bytes = Buffer.from([42, 61, 83]);

function fixture() {
  const authUrl = new URL('https://api.cloudinary.com/v1_1/synthetic/image/download');
  authUrl.searchParams.set('signature', 'synthetic-test-only');
  const client = {
    uploader: {
      upload_stream: vi.fn((options, callback) => new Writable({
        write(_chunk, _encoding, next) { next(); },
        final(next) {
          callback(null, {
            public_id: options.public_id, type: 'authenticated', resource_type: 'image',
            format: 'png', bytes: bytes.length, secure_url: 'https://example.test/not-a-public-result',
          });
          next();
        },
      })),
      destroy: vi.fn().mockResolvedValue({ result: 'not found' }),
    },
    utils: { private_download_url: vi.fn().mockReturnValue(authUrl.href) },
  };
  const fetchImpl = vi.fn().mockResolvedValue(new Response(bytes));
  return { client, fetchImpl, storage: createPrivateCloudStorage({ client, cloudName: 'synthetic', fetchImpl }) };
}

describe('Authenticated Cloudinary storage adapter', () => {
  it('uploads privately and retains only the server storage coordinates', async () => {
    const { client, storage } = fixture();
    const stored = await storage.put(bytes, 'image');
    expect(stored).toMatchObject({ resourceType: 'image', format: 'png', bytes: 3 });
    expect(stored.key).toMatch(/^virexo_private\//);
    expect(stored).not.toHaveProperty('secure_url');
    expect(client.uploader.upload_stream).toHaveBeenCalledWith(expect.objectContaining({ type: 'authenticated', overwrite: false }), expect.any(Function));
  });

  it('fetches an expiring authenticated link only from the expected provider route', async () => {
    const { client, fetchImpl, storage } = fixture();
    expect(await storage.read(descriptor)).toEqual(bytes);
    expect(client.utils.private_download_url).toHaveBeenCalledWith(key, 'png', expect.objectContaining({
      type: 'authenticated', resource_type: 'image', expires_at: expect.any(Number),
    }));
    expect(fetchImpl).toHaveBeenCalledWith(expect.any(URL), expect.objectContaining({ redirect: 'error', signal: expect.any(AbortSignal) }));
    await storage.remove({ key, resourceType: 'image' });
    expect(client.uploader.destroy).toHaveBeenCalledWith(key, expect.objectContaining({ type: 'authenticated', resource_type: 'image' }));
  });

  it('rejects an unexpected download origin and bounds an incorrect response size', async () => {
    const { client, fetchImpl, storage } = fixture();
    client.utils.private_download_url.mockReturnValueOnce('https://example.test/download');
    await expect(storage.read(descriptor)).rejects.toMatchObject({ code: 'PRIVATE_STORAGE_UNAVAILABLE' });
    expect(fetchImpl).not.toHaveBeenCalled();
    fetchImpl.mockResolvedValueOnce(new Response(Buffer.alloc(4)));
    await expect(storage.read(descriptor)).rejects.toMatchObject({ code: 'PRIVATE_STORAGE_UNAVAILABLE' });
    await expect(storage.remove({ ...descriptor, key: 'ordinary/public/file' })).rejects.toMatchObject({ code: 'PRIVATE_STORAGE_UNAVAILABLE' });
    expect(client.uploader.destroy).not.toHaveBeenCalled();
  });
});
