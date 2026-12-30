import { useEffect, useRef, useState } from 'react';
import { reportApi } from '../../api/reportApi';

const targetFields = { user: 'reportedUserId', message: 'reportedMessageId', conversation: 'reportedConversationId' };
const reasons = [
  ['spam', 'Spam'], ['harassment', 'Harassment'], ['inappropriate', 'Inappropriate content'], ['other', 'Other'],
];
const maxDescription = 2000;

export function ReportModal({ isOpen, ...props }) {
  if (!isOpen || !Object.hasOwn(targetFields, props.targetType) || typeof props.targetId !== 'string' || !props.targetId) return null;
  return <ReportDialog key={`${props.targetType}:${props.targetId}`} {...props} />;
}

function ReportDialog({ onClose, targetType, targetId, targetName }) {
  const dialog = useRef(null);
  const request = useRef(null);
  const session = useRef(null);
  const [reason, setReason] = useState('spam');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const node = dialog.current;
    const focus = document.activeElement;
    const abort = new AbortController();
    session.current = abort;
    node.showModal();
    return () => {
      abort.abort();
      request.current = null;
      if (node.open) node.close();
      if (focus instanceof HTMLElement && focus.isConnected) focus.focus();
    };
  }, []);

  async function submit(event) {
    event.preventDefault();
    const abort = session.current;
    if (!abort || abort.signal.aborted || request.current || success) return;
    request.current = abort;
    setSubmitting(true);
    setError('');
    const target = targetFields[targetType];
    try {
      const result = await reportApi.createReport({ [target]: targetId, reason, description: description.trim() }, abort.signal);
      if (abort.signal.aborted) return;
      if (typeof result?.report?.id !== 'string' || result.report[target] !== targetId) throw new Error('Invalid report response');
      setSuccess(true);
    } catch (failure) {
      if (!abort.signal.aborted) setError(failure.response?.status === 404
        ? 'This report target is no longer available.' : 'Could not submit your report. Please try again.');
    } finally {
      if (request.current === abort) request.current = null;
      if (!abort.signal.aborted) setSubmitting(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="report-title" onCancel={event => { event.preventDefault(); onClose(); }}
    className="mx-auto my-auto w-[min(92vw,28rem)] max-h-[85dvh] overflow-auto rounded-xl border border-slate-300 bg-white p-5 text-slate-900 backdrop:bg-black/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <header className="flex items-start justify-between gap-3">
      <h2 id="report-title" className="text-lg font-semibold">Report {targetType}</h2>
      <button type="button" className="min-h-11 px-2" onClick={onClose}>Close</button>
    </header>
    <p className="my-2 text-sm break-words">Reporting {targetName || 'this item'}. Reports are reviewed by moderators.</p>
    {success ? <p className="py-4 font-medium" role="status">Report submitted.</p> : <form className="space-y-4" onSubmit={submit}>
      <div>
        <label htmlFor="report-reason" className="block font-medium">Reason</label>
        <select id="report-reason" className="min-h-11 w-full rounded-md border border-slate-300 bg-transparent px-2 dark:border-slate-600" value={reason}
          disabled={submitting} onChange={event => setReason(event.target.value)}>
          {reasons.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="report-description" className="block font-medium">Description (optional)</label>
        <textarea id="report-description" className="w-full rounded-md border border-slate-300 bg-transparent p-2 dark:border-slate-600" value={description}
          maxLength={maxDescription} rows={4} disabled={submitting} onChange={event => setDescription(event.target.value)} aria-describedby="report-length" />
        <p id="report-length" className="text-sm">{description.length}/{maxDescription}</p>
      </div>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="flex flex-wrap justify-end gap-3">
        <button type="button" className="min-h-11 px-3" onClick={onClose}>Cancel</button>
        <button type="submit" disabled={submitting} className="min-h-11 rounded-md bg-red-700 px-4 text-white disabled:opacity-50">{submitting ? 'Submitting…' : 'Submit report'}</button>
      </div>
    </form>}
  </dialog>;
}
