import { useEffect, useRef } from 'react';

export function SignOutQueueDialog({ pending, busy, onCancel, onKeep, onDiscard }) {
  const dialog = useRef(null);
  const cancel = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    cancel.current?.focus();
    return () => node.close();
  }, []);
  return (
    <dialog ref={dialog} onCancel={(event) => {
      event.preventDefault();
      if (!busy) onCancel();
    }} aria-labelledby="sign-out-queue-title" className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-zinc-900 p-5 text-zinc-100 backdrop:bg-black/70">
      <h2 id="sign-out-queue-title" className="text-lg font-semibold">Unsent messages on this device</h2>
      <p className="my-3 text-sm text-zinc-300">{pending} {pending === 1 ? 'message is' : 'messages are'} waiting to send. You can keep them for next time or discard them from this browser. This won’t remove messages already sent or queues on other devices.</p>
      <div className="flex flex-col gap-2">
        <button type="button" className="min-h-11 rounded border px-3" disabled={busy} onClick={onKeep}>Keep queue and sign out</button>
        <button type="button" className="min-h-11 rounded border border-red-400/50 px-3 text-red-200" disabled={busy} onClick={onDiscard}>Discard local queue and sign out</button>
        <button type="button" ref={cancel} className="min-h-11 underline" disabled={busy} onClick={onCancel}>Cancel</button>
      </div>
    </dialog>
  );
}
