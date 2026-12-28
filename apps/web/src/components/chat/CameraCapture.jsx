import { useEffect, useRef, useState } from 'react';

const MAX_SIDE = 1280;
const stop = (stream) => stream?.getTracks().forEach((track) => track.stop());

export function CameraCapture({ onClose, onPhoto }) {
  const dialog = useRef(null);
  const video = useRef(null);
  const stream = useRef(null);
  const active = useRef(false);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    active.current = true;
    const node = dialog.current;
    node.showModal();
    return () => {
      active.current = false;
      stop(stream.current);
      node.close();
    };
  }, []);

  async function startCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Camera access isn’t available here. You can choose an image instead.');
      return;
    }
    setError('');
    setStatus('loading');
    let opened;
    try {
      opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (!active.current || !video.current) {
        stop(opened);
        return;
      }
      stream.current = opened;
      video.current.srcObject = opened;
      await video.current.play();
      if (active.current) setStatus('ready');
    } catch {
      stop(opened);
      if (active.current) {
        stream.current = null;
        setStatus('idle');
        setError('Couldn’t open the camera. Check camera access or choose an image instead.');
      }
    }
  }

  function capture() {
    if (status !== 'ready' || !video.current?.videoWidth) return;
    const source = video.current;
    const ratio = Math.min(1, MAX_SIDE / Math.max(source.videoWidth, source.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(source.videoWidth * ratio));
    canvas.height = Math.max(1, Math.round(source.videoHeight * ratio));
    const context = canvas.getContext('2d');
    if (!context) return setError('Couldn’t capture the photo. Choose an image instead.');
    setStatus('saving');
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!active.current) return;
      if (!blob) {
        setStatus('ready');
        setError('Couldn’t save the photo. Try taking it again.');
        return;
      }
      onPhoto(new File([blob], 'camera-photo.jpg', { type: 'image/jpeg' }));
      onClose();
    }, 'image/jpeg', 0.84);
  }

  return (
    <dialog ref={dialog} aria-labelledby="virexo-camera-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border bg-zinc-900 p-5 text-zinc-100 backdrop:bg-black/70">
      <h2 id="virexo-camera-title" className="text-lg font-semibold">Camera photo</h2>
      <p className="my-2 text-sm">A photo is attached only when you capture it. You still choose when to send it.</p>
      <video ref={video} playsInline muted hidden={status === 'idle'}
        aria-label="Camera preview" className="my-3 max-h-[50vh] w-full rounded-lg bg-black object-contain" />
      {error && <p role="alert" className="text-sm">{error}</p>}
      {status === 'loading' && <p role="status">Waiting for camera access…</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {status === 'idle' && <button type="button" className="min-h-11 rounded border px-3" onClick={() => void startCamera()}>Start camera</button>}
        {status === 'ready' && <button type="button" className="min-h-11 rounded border px-3" onClick={capture}>Capture photo</button>}
        <button type="button" className="min-h-11 rounded border px-3" onClick={onClose}>Close camera</button>
      </div>
    </dialog>
  );
}
