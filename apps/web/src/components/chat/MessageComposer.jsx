import { useEffect, useRef, useState } from 'react';
import { Check, Edit2, FileText, Mic, Paperclip, RotateCcw, Send, Square, Trash2, X } from 'lucide-react';

const MAX_FILES = 4;
const MAX_BYTES = 10 * 1024 * 1024;
const types = ['image/jpeg','image/png','image/gif','image/webp','video/mp4','video/webm','audio/mpeg','audio/wav','audio/webm','audio/ogg','application/pdf'];

export function MessageComposer({ inputText, onInputChange, onSend, sending, failedMessages = [], onRetryFailed, disabled, placeholder = 'Write a message…', replyingTo, onCancelReply, editingMessage, onCancelEdit, onSubmitEdit, pendingAttachments = [], uploadAttachment, removePendingAttachment }) {
  const input = useRef(null);
  const files = useRef(null);
  const recorder = useRef(null);
  const streamRef = useRef(null);
  const timerRef = useRef(null);
  const cancelled = useRef(false);
  const mounted = useRef(false);
  const [recording, setRecording] = useState(false);
  const [awaitingMic, setAwaitingMic] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      cancelled.current = true;
      clearInterval(timerRef.current);
      if (recorder.current?.state === 'recording') recorder.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    if (editingMessage) {
      onInputChange({ target: { value: editingMessage.content } });
      input.current?.focus();
    }
  }, [editingMessage, onInputChange]);

  const uploading = pendingAttachments.some((item) => item.uploading);
  const uploadFailed = pendingAttachments.some((item) => item.error);
  const ready = pendingAttachments.some((item) => item.attachment && !item.error);
  const sendDisabled = disabled || sending || recording || awaitingMic || uploading || uploadFailed || (!inputText.trim() && (editingMessage || !ready));
  const attachmentDisabled = disabled || sending || recording || awaitingMic || !!editingMessage || pendingAttachments.length >= MAX_FILES;

  function addFiles(event) {
    const chosen = Array.from(event.target.files || []);
    event.target.value = '';
    setError('');
    const available = MAX_FILES - pendingAttachments.length;
    if (chosen.length > available) {
      setError('You can add up to four files per message.');
      return;
    }
    if (chosen.some((file) => !types.includes(file.type) || file.size === 0 || file.size > MAX_BYTES)) {
      setError('Choose JPEG, PNG, GIF, WebP, MP4, WebM, MP3, WAV, OGG or PDF files up to 10 MB each.');
      return;
    }
    chosen.forEach(uploadAttachment);
  }

  async function record() {
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This browser does not support recording voice notes.');
      return;
    }
    setAwaitingMic(true);
    try {
      const mime = ['audio/webm','audio/ogg'].find((type) => MediaRecorder.isTypeSupported(type));
      if (!mime) throw new Error('This browser cannot record a compatible audio file.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const current = new MediaRecorder(stream, { mimeType: mime });
      recorder.current = current;
      const chunks = [];
      cancelled.current = false;
      let elapsed = 0;
      current.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      current.onstop = () => {
        clearInterval(timerRef.current);
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (!mounted.current) return;
        setRecording(false);
        if (cancelled.current || !chunks.length) return;
        const name = `voice-note-${Date.now()}.${mime === 'audio/ogg' ? 'ogg' : 'webm'}`;
        const file = new File(chunks, name, { type: mime });
        if (file.size > MAX_BYTES) setError('This recording is over 10 MB. Try a shorter voice note.');
        else uploadAttachment(file);
      };
      current.start();
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => {
        elapsed += 1;
        setSeconds(elapsed);
        if (elapsed >= 120 && current.state === 'recording') current.stop();
      }, 1000);
    } catch (failure) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      if (mounted.current) setError(failure?.name === 'NotAllowedError'
        ? 'Microphone access was denied. You can still attach an audio file.'
        : 'The microphone is unavailable. You can still attach an audio file.');
    } finally {
      if (mounted.current) setAwaitingMic(false);
    }
  }

  function stop(discard) {
    if (recorder.current?.state === 'recording') {
      cancelled.current = discard;
      recorder.current.stop();
    }
  }

  function submit(event) {
    event.preventDefault();
    if (sendDisabled) return;
    if (editingMessage) {
      onSubmitEdit?.(editingMessage.id, inputText.trim());
      onInputChange({ target: { value: '' } });
    } else {
      onSend(event);
    }
  }

  return (
    <section className="vx-composer" aria-label="Compose a message">
      {(editingMessage || replyingTo) && (
        <div className="vx-composer-context">
          <div>{editingMessage ? <><Edit2 size={15} aria-hidden="true" /> Editing message</> : <>Replying to {replyingTo.sender?.displayName || replyingTo.sender?.username || 'a message'}</>}</div>
          {replyingTo && !editingMessage && <p>{replyingTo.content || 'Attachment'}</p>}
          <button type="button" className="vx-icon" aria-label={editingMessage ? 'Cancel editing' : 'Cancel reply'} onClick={() => {
            if (editingMessage) {
              onCancelEdit?.();
              onInputChange({ target: { value: '' } });
            } else onCancelReply?.();
          }}><X size={18} aria-hidden="true" /></button>
        </div>
      )}
      {failedMessages.map((message) => (
        <div className="vx-upload-row" key={message.idempotencyKey} role="alert"><span>Couldn’t send: {message.content || 'Attachment'}</span><button type="button" className="vx-icon" aria-label="Retry failed message" onClick={() => onRetryFailed?.(message.idempotencyKey)}><RotateCcw size={17} aria-hidden="true" /></button></div>
      ))}
      {pendingAttachments.length > 0 && (
        <ul className="vx-uploads" aria-label="Attachments">
          {pendingAttachments.map((item) => (
            <li className="vx-upload-row" key={item.clientId}>
              <FileText size={17} aria-hidden="true" /><span><strong>{item.file.name}</strong><small role="status">{item.error || (item.uploading ? `Uploading ${Number.isFinite(item.progress) ? item.progress : 0}%` : 'Ready to send')}</small></span>
              <button type="button" className="vx-icon" onClick={() => removePendingAttachment(item.clientId)} aria-label={`Remove ${item.file.name}`}><X size={17} aria-hidden="true" /></button>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="vx-composer-error" role="alert">{error}</p>}
      <form className="vx-composer-bar" onSubmit={submit}>
        <button type="button" className="vx-icon" onClick={() => files.current?.click()} disabled={attachmentDisabled} aria-label="Attach files, up to four files and 10 MB each"><Paperclip size={22} aria-hidden="true" /></button>
        <input type="file" hidden ref={files} multiple onChange={addFiles} accept={types.join(',')} />
        {recording ? (
          <>
            <span className="vx-recording" role="status">Recording {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
            <button type="button" className="vx-icon" onClick={() => stop(true)} aria-label="Discard recording"><Trash2 size={19} aria-hidden="true" /></button>
            <button type="button" className="vx-icon vx-icon-primary" onClick={() => stop(false)} aria-label="Attach recording"><Square size={18} aria-hidden="true" /></button>
          </>
        ) : (
          <>
            <textarea ref={input} rows={1} value={inputText} onChange={onInputChange} disabled={disabled} placeholder={placeholder} aria-label="Message" maxLength={2000}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }} />
            <button type="button" className="vx-icon" onClick={record} disabled={attachmentDisabled} aria-label="Record voice note"><Mic size={20} aria-hidden="true" /></button>
            <button type="submit" className="vx-icon vx-icon-primary" disabled={sendDisabled} aria-label={editingMessage ? 'Save edit' : 'Send message'}>{editingMessage ? <Check size={20} aria-hidden="true" /> : <Send size={20} aria-hidden="true" />}</button>
          </>
        )}
      </form>
    </section>
  );
}
