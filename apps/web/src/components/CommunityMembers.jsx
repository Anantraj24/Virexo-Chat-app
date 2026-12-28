import { useCallback, useEffect, useRef, useState } from 'react';
import { listCommunityMembersRequest, updateCommunityBanRequest } from '../api/communityApi.js';

export function CommunityMembers({ id }) {
  const [members, setMembers] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [showBans, setShowBans] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [confirm, setConfirm] = useState(null);
  const [saving, setSaving] = useState(false);
  const scope = useRef(null);
  const busyList = useRef(null);

  const load = useCallback(async (after) => {
    const abort = scope.current;
    if (!abort || abort.signal.aborted || busyList.current === abort) return;
    busyList.current = abort;
    setLoading(true);
    try {
      const { data } = await listCommunityMembersRequest(id, showBans, after, abort.signal);
      if (!abort.signal.aborted) {
        setMembers((current) => {
          const rows = new Map((after ? current : []).map((item) => [item.userId, item]));
          for (const item of data.members) rows.set(item.userId, item);
          return [...rows.values()];
        });
        setCursor(data.nextCursor);
      }
    } catch {
      if (!abort.signal.aborted) setNotice('Could not load this list. Try refreshing.');
    } finally {
      if (busyList.current === abort) busyList.current = null;
      if (!abort.signal.aborted) setLoading(false);
    }
  }, [id, showBans]);

  useEffect(() => {
    const abort = new AbortController();
    scope.current = abort;
    void load(null);
    return () => abort.abort();
  }, [load]);

  async function update(person) {
    const abort = scope.current;
    if (saving || loading || !abort || abort.signal.aborted) return;
    setSaving(true);
    setNotice('');
    try {
      await updateCommunityBanRequest(id, person.userId, !showBans, abort.signal);
      if (!abort.signal.aborted) {
        setConfirm(null);
        setNotice(showBans ? 'Ban lifted. Membership was not restored.' : 'Member removed and blocked from rejoining.');
        await load(null);
      }
    } catch (failure) {
      if (!abort.signal.aborted) setNotice(failure.response?.data?.error?.message || 'Could not update this member.');
    } finally { if (!abort.signal.aborted) setSaving(false); }
  }

  return <div className="space-y-2 border-l border-zinc-600 pl-3">
    <div className="flex flex-wrap gap-3">
      {[false, true].map((banned) => <button key={String(banned)} type="button" className="min-h-11 underline"
        aria-pressed={showBans === banned} disabled={saving}
        onClick={() => { if (showBans !== banned) { setMembers([]); setCursor(null); setConfirm(null); setNotice(''); setShowBans(banned); } }}>
        {banned ? 'Banned accounts' : 'Current members'}
      </button>)}
      <button type="button" className="min-h-11 underline" disabled={loading || saving}
        onClick={() => { setNotice(''); void load(null); }}>Refresh members</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {loading && <p role="status">Loading members…</p>}
    {!loading && !members.length && <p>{showBans ? 'No banned accounts.' : 'No members found.'}</p>}
    <ul>
      {members.map((person) => <li key={person.userId} className="border-b border-zinc-700">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>@{person.user.username}{person.role === 'owner' ? ' · Owner' : ''}</span>
          {person.role !== 'owner' && <button type="button" className="min-h-11 underline" disabled={saving || loading}
            onClick={() => showBans ? void update(person) : setConfirm(person.userId)}>
            {showBans ? 'Lift ban for' : 'Ban'} {person.user.username}
          </button>}
        </div>
        {confirm === person.userId && <div className="my-2 rounded border border-orange-600 p-2">
          <p>Remove this account from the community and every channel, and prevent it from rejoining?</p>
          <button type="button" className="mr-4 min-h-11 underline" disabled={saving}
            onClick={() => void update(person)}>Confirm ban</button>
          <button type="button" className="min-h-11 underline" disabled={saving}
            onClick={() => setConfirm(null)}>Cancel ban</button>
        </div>}
      </li>)}
    </ul>
    {cursor && <button type="button" className="min-h-11 underline" disabled={saving || loading}
      onClick={() => void load(cursor)}>Load more members</button>}
  </div>;
}
