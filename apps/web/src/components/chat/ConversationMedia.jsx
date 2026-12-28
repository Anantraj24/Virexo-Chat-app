import { useCallback, useEffect, useRef, useState } from 'react';
import { getConversationMediaRequest } from '../../api/mediaApi.js';
import { PrivateAttachmentDownload } from './PrivateAttachmentDownload.jsx';

const filters = [
  ['', 'All files'], ['image', 'Photos'], ['video', 'Videos'], ['audio', 'Audio'], ['document', 'Documents'],
];

export function ConversationMedia({ roomId }) {
  const [type, setType] = useState('');
  const [fresh, setFresh] = useState(0);
  return (
    <section aria-label="Shared private files">
      <div className="flex flex-wrap items-center justify-between">
        <label className="flex items-center gap-2">File type
          <select className="min-h-11 rounded border bg-transparent px-2" value={type} onChange={(event) => setType(event.target.value)}>
            {filters.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <button type="button" className="min-h-11 underline" onClick={() => setFresh((value) => value + 1)}>Refresh files</button>
      </div>
      <FilePages key={`${roomId}:${type}:${fresh}`} roomId={roomId} type={type} />
    </section>
  );
}

function FilePages({ roomId, type }) {
  const [files, setFiles] = useState([]);
  const [nextPage, setNextPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef(null);

  const load = useCallback(async (page) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError('');
    try {
      const response = await getConversationMediaRequest(roomId, { ...page, ...(type ? { type } : {}) }, controller.signal);
      if (controller.signal.aborted) return;
      setFiles((previous) => page
        ? [...previous, ...response.data.files.filter((file) => !previous.some(({ id }) => id === file.id))]
        : response.data.files);
      setNextPage(response.data.nextPage);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if ([401, 403, 404].includes(failure.status)) {
        setFiles([]);
        setNextPage(null);
        setError('Shared files are unavailable for this conversation.');
      } else {
        setError('Could not load shared files. Try again.');
      }
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [roomId, type]);

  useEffect(() => {
    void load();
    return () => { request.current?.abort(); request.current = null; };
  }, [load]);

  return (
    <>
      {loading && <p role="status">Loading shared files…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !error && !files.length && <p className="vx-list-state">No shared private files match this filter.</p>}
      {files.length > 0 && <ul>
        {files.map((file) => <li key={file.id}><PrivateAttachmentDownload attachment={file} allowPreview /></li>)}
      </ul>}
      {nextPage && <button type="button" disabled={loading} className="min-h-11 underline"
        onClick={() => void load(nextPage)}>Load more files</button>}
    </>
  );
}
