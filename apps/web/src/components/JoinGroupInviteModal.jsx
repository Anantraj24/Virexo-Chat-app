import { useState } from 'react';
import { acceptGroupInviteRequest } from '../api/conversationApi';
import { Modal } from './ui/Modal';

export function JoinGroupInviteModal({ onClose, onJoined }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function join(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await acceptGroupInviteRequest(code.trim());
      onJoined(response.data.conversationId);
    } catch (failure) {
      setError(failure.message || 'This invitation could not be accepted.');
      setBusy(false);
    }
  }

  return <Modal isOpen onClose={onClose} title="Join a group">
    <form className="space-y-3" onSubmit={join}>
      <p>Paste the invite code sent to your Virexo account.</p>
      <label className="grid gap-1">Group invite code
        <input className="min-h-11 rounded border border-zinc-600 bg-transparent px-2 font-mono"
          value={code} onChange={(event) => setCode(event.target.value)}
          autoComplete="off" spellCheck={false} required />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="min-h-11 underline" type="submit" disabled={busy || !code.trim()}>{busy ? 'Joining…' : 'Join group'}</button>
    </form>
  </Modal>;
}
