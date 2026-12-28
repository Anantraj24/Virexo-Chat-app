import { useEffect, useRef, useState } from 'react';
import { createChannelRequest, joinChannelRequest, listChannelsRequest } from '../api/communityApi.js';

export function CommunityChannels({ community, onOpenChannel }) {
  const [channels, setChannels] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [name, setName] = useState('');
  const [announcementOnly, setAnnouncementOnly] = useState(false);
  const scope = useRef(null);

  useEffect(() => {
    const abort = new AbortController();
    scope.current = abort;
    listChannelsRequest(community.id, abort.signal)
      .then(({ data }) => { if (!abort.signal.aborted) setChannels(data.channels); })
      .catch(() => { if (!abort.signal.aborted) setError('Could not load channels.'); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [community.id, retry]);

  async function open(channel) {
    const abort = scope.current;
    if (busy || !abort || abort.signal.aborted) return;
    setBusy(true);
    setError('');
    try {
      if (!channel.joined) await joinChannelRequest(community.id, channel.id, abort.signal);
      if (!abort.signal.aborted) onOpenChannel(channel.id);
    } catch {
      if (!abort.signal.aborted) setError('Could not open this channel. Try again.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  async function create(event) {
    event.preventDefault();
    const abort = scope.current;
    if (busy || !name.trim() || !abort || abort.signal.aborted) return;
    setBusy(true);
    setError('');
    try {
      const { data } = await createChannelRequest(community.id, { name, announcementOnly });
      if (!abort.signal.aborted) {
        setChannels((current) => [...current, data.channel]);
        setName('');
        setAnnouncementOnly(false);
      }
    } catch (failure) {
      if (!abort.signal.aborted) setError(failure.message || 'Could not create this channel.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }

  return <div className="mt-2 space-y-2 border-l border-zinc-600 pl-3">
    {loading && <p role="status">Loading channels…</p>}
    {error && <p role="alert">{error} <button type="button" className="min-h-11 underline" disabled={busy || loading}
      onClick={() => { setError(''); setLoading(true); setRetry((n) => n + 1); }}>Refresh channels</button></p>}
    {!loading && !error && !channels.length && <p>No channels yet.</p>}
    <ul>
      {channels.map((channel) => <li key={channel.id} className="flex flex-wrap items-center justify-between gap-x-3 border-b border-zinc-700">
        <div className="min-w-0 break-words">
          <strong>{channel.name}</strong>
          {channel.announcementOnly && <span className="ml-2 text-sm">Announcements</span>}
          {channel.description && <p className="text-sm">{channel.description}</p>}
        </div>
        <button type="button" className="min-h-11 underline" disabled={busy}
          onClick={() => void open(channel)}>{channel.joined ? 'Open' : 'Join'} {channel.name}</button>
      </li>)}
    </ul>
    {community.viewerRole === 'owner' && <form onSubmit={create} className="grid gap-2">
      <label className="grid gap-1">Channel name<input className="min-h-11 rounded border border-zinc-600 bg-transparent px-2"
        maxLength={100} required value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={announcementOnly}
        onChange={(e) => setAnnouncementOnly(e.target.checked)} /> Announcements only</label>
      <button type="submit" className="min-h-11 underline" disabled={loading || busy || !name.trim()}>Create channel</button>
    </form>}
  </div>;
}
