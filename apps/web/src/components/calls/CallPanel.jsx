import { useEffect, useRef, useState } from 'react';

export function CallPanel({ controller }) {
  const { view, stream, busy, state, error, end, accept, mute, setMute, video, setVideo } = controller;
  const dialog = useRef(null);
  const remote = useRef(null);
  const [blockedMedia, setBlockedMedia] = useState(null);
  const [callId, ringing, incoming] = [view?.id, view?.state === 'ringing', view?.incoming];

  useEffect(() => {
    const element = dialog.current;
    if (!callId || !element) return;
    const origin = document.activeElement;
    element.showModal();
    return () => {
      if (element.open) element.close();
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus();
    };
  }, [callId]);

  useEffect(() => {
    const element = remote.current;
    if (ringing || !element || !stream) return;
    let active = true;
    element.srcObject = stream;
    void element.play().then(
      () => { if (active) setBlockedMedia(null); },
      () => { if (active) setBlockedMedia(callId); },
    );
    return () => {
      active = false;
      element.srcObject = null;
    };
  }, [stream, ringing, callId]);

  if (!view) return error ? <p className="vx-banner" role="status">{error}</p> : null;
  const needsPlayback = !ringing && blockedMedia === callId;
  const resumeMedia = () => {
    const element = remote.current;
    if (!element) return;
    void element.play().then(
      () => { if (remote.current === element && element.srcObject === stream) setBlockedMedia(null); },
      () => {},
    );
  };
  const heading = view.kind === 'video' ? 'Video call' : 'Voice call';
  const status = ringing ? (incoming ? 'Incoming call' : 'Ringing…')
    : state === 'connected' ? 'Connected' : 'Connecting media…';
  return <dialog ref={dialog} aria-labelledby="vx-call-title"
    className="m-auto w-[min(92vw,36rem)] max-h-[90dvh] rounded-xl border border-zinc-700 bg-zinc-900 p-4 text-zinc-100 backdrop:bg-black/70"
    onCancel={(event) => { event.preventDefault(); if (!busy) void end(); }}>
    <h2 id="vx-call-title" className="text-lg font-semibold">{heading}</h2>
    <p role="status" className="my-2">{error || status}</p>
    {!ringing && (view.kind === 'video'
      ? <video ref={remote} className="w-full aspect-video bg-black" playsInline aria-label="Remote video" />
      : <audio ref={remote} controls aria-label="Remote audio" />)}
    {needsPlayback && <button type="button" className="mt-2 min-h-11 underline" onClick={resumeMedia}>
      Play remote {view.kind === 'video' ? 'video' : 'audio'}
    </button>}
    <div className="mt-4 flex flex-wrap gap-2">
      {ringing && incoming && <button type="button" disabled={busy} className="min-h-11 rounded bg-teal-800 px-3"
        onClick={() => void accept()}>Accept</button>}
      {!ringing && <>
        <button type="button" disabled={busy} aria-pressed={mute} className="min-h-11 px-3 underline"
          onClick={() => setMute(!mute)}>Mute microphone</button>
        {view.kind === 'video' && <button type="button" disabled={busy} aria-pressed={video} className="min-h-11 px-3 underline"
          onClick={() => setVideo(!video)}>Camera off</button>}
      </>}
      <button type="button" disabled={busy} className="min-h-11 rounded bg-red-800 px-3"
        onClick={() => void end()}>{ringing ? (incoming ? 'Decline' : 'Cancel call') : 'End call'}</button>
    </div>
  </dialog>;
}
