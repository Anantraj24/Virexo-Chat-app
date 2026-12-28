import { useCallback, useEffect, useRef, useState } from 'react';
import { getDraftRequest, putDraftRequest } from '../../api/conversationApi';
import { useAuthStore } from '../../store/useAuthStore';

export function SyncedDraftControls({ accountId, roomId, online, text, onLoad }) {
  const token = useAuthStore((state) => state.accessToken);
  const [state, setState] = useState({ status: 'loading', draft: null });
  const request = useRef(null);

  const run = useCallback(async (kind, draft = null, body = null) => {
    if (!online || !token || useAuthStore.getState().user?.id !== accountId) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const options = {
      signal: controller.signal,
      skipAuthRefresh: true,
      headers: { Authorization: `Bearer ${token}` },
    };
    const stillCurrent = () => !controller.signal.aborted && useAuthStore.getState().user?.id === accountId;
    setState((old) => ({ ...old, status: 'loading' }));
    try {
      const result = kind === 'load'
        ? await getDraftRequest(roomId, options)
        : await putDraftRequest(roomId, { scope: draft.scope, revision: draft.revision, body }, options);
      if (stillCurrent()) setState({ status: kind === 'load' ? 'ready' : body === null ? 'cleared' : 'saved', draft: result.data.draft });
    } catch (error) {
      if (!stillCurrent()) return;
      const status = error?.code === 'DRAFT_SYNC_UNAVAILABLE' ? 'disabled' : error?.status === 409 ? 'conflict' : 'failed';
      setState({ status, draft: null });
    }
  }, [accountId, online, roomId, token]);

  useEffect(() => {
    void run('load');
    return () => request.current?.abort();
  }, [run]);

  if (state.status === 'disabled') return null;
  const { draft, status } = state;
  const pending = status === 'loading';
  const message = !online ? 'Reconnect to sync drafts.'
    : pending ? 'Checking synced draft…'
      : status === 'conflict' ? 'Another device changed the draft. Refresh before saving again.'
        : status === 'failed' ? 'Could not sync. Your current text is unchanged.'
          : status === 'saved' ? 'Draft saved for your other devices.'
            : status === 'cleared' ? 'Saved draft cleared.'
              : draft?.body ? 'A saved draft is available.' : 'No saved draft.';

  return (
    <div className="vx-draft-sync">
      <p role="status" className="text-xs">{message}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="vx-draft-button" disabled={!online || pending} onClick={() => void run('load')}>Refresh draft</button>
        <button type="button" className="vx-draft-button" disabled={!online || pending || !draft || !text.trim() || text.length > 2000}
          onClick={() => void run('save', draft, text)}>Save draft</button>
        {draft?.body && (
          <>
            <button type="button" className="vx-draft-button" disabled={pending || Boolean(text)} onClick={() => onLoad(draft.body)}>Use saved draft</button>
            <button type="button" className="vx-draft-button" disabled={!online || pending} onClick={() => void run('save', draft, null)}>Clear saved draft</button>
          </>
        )}
      </div>
    </div>
  );
}
