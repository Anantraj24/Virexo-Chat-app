import { useState } from 'react';
import { issueGroupInviteRequest, revokeGroupInviteRequest } from '../api/conversationApi';
import { searchUsersRequest } from '../api/userApi';

export function GroupInvitePanel({ conversationId }) {
  const [query, setQuery] = useState('');
  const [invite, setInvite] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');

  async function issue(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      const username = query.trim().replace(/^@/, '');
      const search = await searchUsersRequest(username);
      const recipient = search.data.users?.find((user) => user.username.toLowerCase() === username.toLowerCase());
      if (!recipient) {
        setNotice('No account matches that exact username.');
        return;
      }
      const response = await issueGroupInviteRequest(conversationId, recipient.id);
      setInvite({ ...response.data.invite, username: recipient.username });
      setNotice('Invitation ready. Share the code privately with that account.');
    } catch (error) {
      setNotice(error.message || 'Could not create the invitation.');
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!invite || busy) return;
    setBusy(true);
    setNotice('');
    try {
      await revokeGroupInviteRequest(conversationId, invite.id);
      setInvite(null);
      setNotice('Any unused invitation for this account is now revoked.');
    } catch {
      setNotice('Could not revoke the invitation. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="space-y-3 rounded-lg border border-zinc-700 p-3">
      <summary className="cursor-pointer">Invite by username</summary>
      <p className="text-sm">Codes work only for the chosen account and expire after 24 hours. Joining grants access to this group’s existing history.</p>
      <form onSubmit={issue} className="flex flex-wrap items-end gap-2">
        <label className="grid flex-1 gap-1">Exact Virexo username
          <input required maxLength={64} value={query} onChange={(event) => setQuery(event.target.value)}
            className="min-h-11 rounded border border-zinc-600 bg-transparent px-2" autoComplete="off" />
        </label>
        <button type="submit" className="min-h-11 px-2 underline" disabled={busy || !query.trim() || Boolean(invite)}>Create invite</button>
      </form>
      {invite && <div className="space-y-2">
        <label className="grid gap-1">Invite code for @{invite.username}
          <input readOnly value={invite.code} className="min-h-11 rounded border border-zinc-600 bg-transparent px-2 font-mono"
            onFocus={(event) => event.target.select()} />
        </label>
        <button type="button" onClick={revoke} className="min-h-11 underline" disabled={busy}>Revoke unused invite</button>
      </div>}
      {notice && <p role="status">{notice}</p>}
    </details>
  );
}
