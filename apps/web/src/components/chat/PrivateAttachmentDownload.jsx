import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { getPrivateAttachmentRequest } from '../../api/mediaApi.js';

export function PrivateAttachmentDownload({ attachment }) {
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const current = useRef(null);

  useEffect(() => () => current.current?.abort(), []);

  async function download() {
    if (current.current) return;
    const request = new AbortController();
    current.current = request;
    setBusy(true);
    setUnavailable(false);
    try {
      const blob = await getPrivateAttachmentRequest(attachment.url, request.signal);
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = attachment.filename || 'attachment';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      if (!request.signal.aborted) setUnavailable(true);
    } finally {
      current.current = null;
      if (!request.signal.aborted) setBusy(false);
    }
  }

  const name = attachment.filename || 'attachment';
  return (
    <div className="mt-2 flex flex-col items-start gap-1">
      <button type="button" className="inline-flex max-w-full items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:underline"
        onClick={download} disabled={busy} aria-label={`Download ${name}`}>
        <Download size={15} aria-hidden="true" />
        <span className="min-w-0 truncate">{busy ? 'Preparing download…' : name}</span>
      </button>
      {unavailable && <span role="alert" className="text-xs">This file is unavailable. Check your connection and try again.</span>}
    </div>
  );
}
