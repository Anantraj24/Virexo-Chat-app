import { useEffect, useRef, useState } from 'react';
import { Download, Eye } from 'lucide-react';
import { getPrivateAttachmentRequest } from '../../api/mediaApi.js';

export function PrivateAttachmentDownload({ attachment, allowPreview = false }) {
  const [pending, setPending] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const [preview, setPreview] = useState(null);
  const current = useRef(null);
  const activePreview = preview && preview.attachmentId === attachment.id ? preview.url : null;
  const canPreview = allowPreview && ['image', 'audio', 'video'].includes(attachment.type);
  const name = attachment.filename || 'attachment';

  useEffect(() => () => current.current?.abort(), [attachment.id]);
  useEffect(() => () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
  }, [preview]);

  async function openFile(action) {
    if (current.current) return;
    const request = new AbortController();
    current.current = request;
    setPending(action);
    setUnavailable(false);
    try {
      const blob = await getPrivateAttachmentRequest(attachment.url, request.signal);
      if (request.signal.aborted) return;
      if (action === 'preview') {
        if (!blob.type.startsWith(`${attachment.type}/`)) throw new Error('This file cannot be previewed.');
        setPreview({ attachmentId: attachment.id, url: URL.createObjectURL(blob) });
        return;
      }

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!request.signal.aborted) setUnavailable(true);
    } finally {
      if (current.current === request) current.current = null;
      if (!request.signal.aborted) setPending('');
    }
  }

  return (
    <div className="mt-2 flex w-full flex-col items-start gap-2">
      <div className="flex max-w-full flex-wrap gap-2">
        <button type="button" className="inline-flex max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:underline"
          onClick={() => openFile('download')} disabled={Boolean(pending)} aria-label={`Download ${name}`}>
          <Download size={15} aria-hidden="true" />
          <span className="min-w-0 truncate">{pending === 'download' ? 'Preparing download…' : name}</span>
        </button>
        {canPreview && <button type="button" className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:underline"
          disabled={Boolean(pending)} onClick={() => activePreview ? setPreview(null) : void openFile('preview')}
          aria-label={activePreview ? `Close preview of ${name}` : `Preview ${name}`}>
          <Eye size={15} aria-hidden="true" />
          {activePreview ? 'Close preview' : pending === 'preview' ? 'Loading preview…' : 'Preview'}
        </button>}
      </div>
      {activePreview && attachment.type === 'image' && <img src={activePreview} alt={name} className="max-h-64 max-w-full rounded-lg object-contain" />}
      {activePreview && attachment.type === 'audio' && <audio src={activePreview} controls preload="none" className="max-w-full" aria-label={name} />}
      {activePreview && attachment.type === 'video' && <video src={activePreview} controls playsInline preload="metadata" className="max-h-64 max-w-full rounded-lg" aria-label={name} />}
      {unavailable && <span role="alert" className="text-xs">This file could not be opened. Check your connection and try again.</span>}
    </div>
  );
}
