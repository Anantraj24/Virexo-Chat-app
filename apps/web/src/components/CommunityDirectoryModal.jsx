import { useCallback, useEffect, useRef, useState } from 'react';
import { acceptCommunityInviteRequest, createCommunityRequest, joinCommunityRequest, listCommunitiesRequest } from '../api/communityApi.js';

import { CommunityChannels } from './CommunityChannels.jsx';
import { CommunityInvites } from './CommunityInvites.jsx';
import { CommunityMembers } from './CommunityMembers.jsx';

export function CommunityDirectoryModal({ onClose, onOpenChannel }) {
  const [expanded, setExpanded] = useState(null);
  const [inviteOwner, setInviteOwner] = useState(null);
  const [manageId, setManageId] = useState(null);
  const [code, setCode] = useState('');
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState('private');
  const request = useRef(null);
  const dialog = useRef(null);
  useEffect(() => {
    const active = document.activeElement;
    const element = dialog.current;
    element.showModal();
    return () => {
      if (element.open) element.close();
      if (active instanceof HTMLElement && active.isConnected) active.focus();
    };
  }, []);


  const load = useCallback(async (after) => {
    if (request.current) return;
    const abort = new AbortController();
    request.current = abort;
    setLoading(true);
    setError('');
    try {
      const { data } = await listCommunitiesRequest(after, abort.signal);
      if (abort.signal.aborted) return;
      setItems((current) => {
        const rows = new Map((after ? current : []).map((row) => [row.id, row]));
        data.communities.forEach((row) => rows.set(row.id, row));
        return [...rows.values()];
      });
      setCursor(data.nextCursor);
    } catch {
      if (!abort.signal.aborted) setError('Could not load communities. Try refreshing this list.');
    } finally {
      if (request.current === abort) {
        request.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void load(null);
    return () => { request.current?.abort(); request.current = null; };
  }, [load]);

  async function create(event) {
    event.preventDefault();
    if (saving || loading) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await createCommunityRequest({ name, description, visibility });
      setItems((current) => [data.community, ...current]);
      setName('');
      setDescription('');
      setVisibility('private');
    } catch (failure) {
      setError(failure.message || 'Could not create this community.');
    } finally {
      setSaving(false);
    }
  }

  async function join(id) {
    if (saving || loading) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await joinCommunityRequest(id);
      setItems((current) => current.map((item) => item.id === id ? data.community : item));
    } catch (failure) {
      setError(failure.message || 'Could not join this community.');
    } finally {
      setSaving(false);
    }
  }

  async function accept(event) {
    event.preventDefault();
    if (saving || loading || !code.trim()) return;
    setSaving(true);
    setError('');
    try {
      const { data } = await acceptCommunityInviteRequest(code.trim());
      setItems((current) => [data.community, ...current.filter((item) => item.id !== data.community.id)]);
      setExpanded(data.community.id);
      setCode('');
    } catch {
      setError('This invitation is not available. Check the code and the signed-in account.');
    } finally { setSaving(false); }
  }

  return <dialog ref={dialog} aria-labelledby="community-directory-title"
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    className="m-auto max-h-[85dvh] w-[min(92vw,38rem)] rounded-xl border border-zinc-700 bg-zinc-900 p-4 text-zinc-100 backdrop:bg-black/65">
    <header className="flex items-center justify-between gap-2">
      <h2 id="community-directory-title" className="font-semibold">Community directory</h2>
      <button type="button" onClick={onClose} className="min-h-11 px-3 underline">Close</button>
    </header>
    <div className="space-y-4">
      {error && <p role="alert">{error}</p>}
      <button type="button" className="min-h-11 underline" disabled={loading || saving} onClick={() => void load(null)}>Refresh communities</button>
      {loading && <p role="status">Loading communities…</p>}
      {!items.length && !loading && !error && <p>No communities to show yet.</p>}
      <ul className="space-y-2">
        {items.map((item) => <li key={item.id} className="rounded border border-zinc-700 p-2">
          <p className="font-semibold break-words">{item.name}</p>
          <p className="text-sm">{item.visibility === 'private' ? 'Private' : 'Public'}{item.viewerRole ? ` · ${item.viewerRole}` : ''}</p>
          {item.description && <p className="break-words text-sm">{item.description}</p>}
          {item.viewerRole && <button type="button" className="mr-3 min-h-11 underline"
            aria-expanded={item.id === expanded}
            onClick={() => setExpanded((current) => current === item.id ? null : item.id)}>Channels in {item.name}</button>}
          {item.viewerRole && item.id === expanded && <CommunityChannels key={item.id} community={item} onOpenChannel={onOpenChannel} />}
          {item.viewerRole === 'owner' && <>
            <button type="button" className="mr-3 min-h-11 underline" aria-expanded={manageId === item.id}
              onClick={() => setManageId((current) => current === item.id ? null : item.id)}>Members of {item.name}</button>
            {manageId === item.id && <CommunityMembers key={item.id} id={item.id} />}
          </>}
          {item.visibility === 'private' && item.viewerRole === 'owner' && <>
            <button type="button" className="min-h-11 underline" aria-expanded={inviteOwner === item.id}
              onClick={() => setInviteOwner((current) => current === item.id ? null : item.id)}>Invitations for {item.name}</button>
            {inviteOwner === item.id && <CommunityInvites key={item.id} id={item.id} />}
          </>}
          {item.visibility === 'public' && !item.viewerRole && <button type="button" disabled={loading || saving}
            className="min-h-11 underline" onClick={() => void join(item.id)}>Join {item.name}</button>}
        </li>)}
      </ul>
      {cursor && <button type="button" className="min-h-11 underline" disabled={loading || saving} onClick={() => void load(cursor)}>Load more communities</button>}
      <details className="space-y-3">
        <summary className="cursor-pointer">Join a private community</summary>
        <form onSubmit={accept} className="grid gap-2">
          <label className="grid gap-1">Invitation code
            <input className="min-h-11 rounded border border-zinc-600 bg-transparent px-2" required maxLength={43}
              autoComplete="off" value={code} onChange={(event) => setCode(event.target.value)} />
          </label>
          <button type="submit" className="min-h-11 underline" disabled={loading || saving || !code.trim()}>Accept community invitation</button>
        </form>
      </details>
      <details className="space-y-3">
        <summary className="cursor-pointer">Create a community</summary>
        <form onSubmit={create} className="grid gap-2">
          <label className="grid gap-1">Community name<input className="min-h-11 rounded border border-zinc-600 bg-transparent px-2"
            maxLength={100} required value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label className="grid gap-1">Description<textarea className="rounded border border-zinc-600 bg-transparent p-2"
            maxLength={500} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
          <label className="grid gap-1">Visibility<select className="min-h-11 rounded border border-zinc-600 bg-zinc-900 px-2"
            value={visibility} onChange={(event) => setVisibility(event.target.value)}>
            <option value="private">Private (members only)</option>
            <option value="public">Public (any signed-in user can find and join)</option>
          </select></label>
          <button type="submit" className="min-h-11 underline" disabled={loading || saving || !name.trim()}>Create community</button>
        </form>
      </details>
    </div>
  </dialog>;
}
