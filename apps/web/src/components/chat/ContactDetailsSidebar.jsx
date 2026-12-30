import { ConversationMedia } from './ConversationMedia.jsx';
import { DirectContactControl } from './DirectContactControl.jsx';
import { ConversationNotificationControl } from './ConversationNotificationControl.jsx';
import { localPrivateMedia, isPrivateAttachmentPath } from '../../api/mediaApi.js';
import { PrivateAttachmentDownload } from './PrivateAttachmentDownload.jsx';
import { useEffect, useRef } from 'react';
import { FileText, X } from 'lucide-react';
import { Avatar } from '../ui/Avatar';

export function ContactDetailsSidebar({ recipient, conversation, onClose, messages = [], isOpen, accountId, notificationPreferenceEnabled = false }) {
  const dialog = useRef(null);
  const close = useRef(null);
  useEffect(() => {
    const element = dialog.current;
    if (!isOpen || !element) return;
    element.showModal();
    close.current?.focus();
    return () => element.close();
  }, [isOpen]);
  if (!isOpen) return null;

  const title = recipient?.displayName || recipient?.username || conversation?.name || 'Conversation';
  const attachments = messages.filter((message) => !message.isDeleted).flatMap((message) => message.attachments || []).filter((attachment) => attachment.url);
  return (
    <dialog ref={dialog} className="vx-details" aria-label="Conversation details" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="vx-details-content">
        <header><h2>Details</h2><button type="button" ref={close} className="vx-tool" aria-label="Close details" onClick={onClose}><X size={19} /></button></header>
        <div className="vx-details-person"><Avatar name={title} src={recipient?.avatarUrl} size="xl" /><h3>{title}</h3>
          {recipient?.username && <p>@{recipient.username}</p>}
          {recipient?.bio && <p>{recipient.bio}</p>}
        </div>
        {notificationPreferenceEnabled && accountId && conversation?.id &&
          <ConversationNotificationControl key={`${accountId}:${conversation.id}`} accountId={accountId} conversationId={conversation.id} />}
        {notificationPreferenceEnabled && accountId && recipient?.id && recipient.id !== accountId && conversation?.type === 'direct' &&
          <DirectContactControl key={`${accountId}:${recipient.id}`} accountId={accountId} peerId={recipient.id} />}
        <h3>Shared files</h3>
        {localPrivateMedia && conversation?.id ? <ConversationMedia key={conversation.id} roomId={conversation.id} /> : attachments.length ? <ul>{attachments.map((file, i) => <li key={file.id || `${file.url}:${i}`}>{isPrivateAttachmentPath(file.url) ? <PrivateAttachmentDownload attachment={file} /> : <a href={file.url} target="_blank" rel="noreferrer"><FileText size={16} aria-hidden="true" /> {file.filename || 'Attachment'}</a>}</li>)}</ul> : <p className="vx-list-state">No shared files in the loaded messages.</p>}
      </div>
    </dialog>
  );
}
