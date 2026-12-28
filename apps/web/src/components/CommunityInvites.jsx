import { useEffect, useRef, useState } from 'react';
import { issueCommunityInviteRequest, listCommunityInvitesRequest, revokeCommunityInviteRequest } from '../api/communityApi.js';

export function CommunityInvites({ id }) {
  const [invites, setInvites] = useState([]);
  const [username, setUsername] = useState('');
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const request = useRef(null);

  useEffect(() => {
    const abort = new AbortController();
    request.current = abort;
    listCommunityInvitesRequest(id, abort.signal)
      .then(({ data }) => { if (!abort.signal.aborted) setInvites(data.invites); })
      .catch(() => { if (!abort.signal.aborted) setNotice('Could not load outstanding invitations. Reopen this section to retry.'); })
      .finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, [id]);

  async function issue(event) {
    event.preventDefault();
    const abort = request.current;
    if (busy || !abort || abort.signal.aborted || !username.trim()) return;
    setBusy(true);
    setNotice('');
    try {
      const { data } = await issueCommunityInviteRequest(id, username.trim(), abort.signal);
      if (abort.signal.aborted) return;
      const { code, ...invite } = data.invite;
      setCreated({ id: invite.id, code, username: invite.recipient.username });
      setInvites((current) => [invite, ...current.filter((item) => item.id !== invite.id)].slice(0, 50));
      setUsername('');
    } catch {
      if (!abort.signal.aborted) setNotice('Could not create an invitation for that username.');
    } finally { if (!abort.signal.aborted) setBusy(false); }
  }

  async function revoke(inviteId) {
    const abort = request.current;
    if (busy || !abort || abort.signal.aborted) return;
    setBusy(true);
    setNotice('');
    try {
      await revokeCommunityInviteRequest(id, inviteId, abort.signal);
      if (abort.signal.aborted) return;
      setInvites((current) => current.filter((invite) => invite.id !== inviteId));
      setCreated((current) => current?.id === inviteId ? null : current);
      setNotice('Invitation revoked.');
    } catch {
      if (!abort.signal.aborted) setNotice('Could not revoke that invitation.');
    } finally { if (!abort.signal.aborted) setBusy(false); }
  }

  return <div className="space-y-2 border-l border-zinc-600 pl-3">
    <form onSubmit={issue} className="grid gap-2">
      <label className="grid gap-1">Recipient username
        <input className="min-h-11 rounded border border-zinc-600 bg-transparent px-2" required maxLength={30}
          pattern="[A-Za-z0-9_]{3,30}" value={username} onChange={(event) => setUsername(event.target.value)} />
      </label>
      <button type="submit" className="min-h-11 underline" disabled={busy || !username.trim()}>Create invitation</button>
    </form>
    {notice && <p role="status">{notice}</p>}
    {created && <div className="space-y-1">
      <p>Share this code with @{created.username}. It expires in 24 hours and can only be used by that account.</p>
      <label className="grid gap-1">Community invitation code
        <input className="min-h-11 rounded border border-zinc-600 bg-transparent px-2 font-mono text-sm"
          readOnly value={created.code} onFocus={(event) => event.target.select()} />
      </label>
    </div>}
    <ul>
      {invites.map((invite) => <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-700">
        <span>@{invite.recipient.username}</span>
        <button type="button" className="min-h-11 underline" disabled={busy}
          onClick={() => void revoke(invite.id)}>Revoke invitation for {invite.recipient.username}</button>
      </li>)}
    </ul>
  </div>;
}
