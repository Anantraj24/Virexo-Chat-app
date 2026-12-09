import { X } from 'lucide-react';
import { Avatar } from '../ui/Avatar';
import { MessageAttachment } from './MessageList';

export function ContactDetailsSidebar({ recipient, conversation, onClose, messages = [], isOpen }) {
  if (!isOpen) return null;
  const name = recipient?.displayName || recipient?.username || conversation?.name || 'Conversation';
  const attachments = messages.filter((message) => !message.isDeleted).slice().reverse()
    .flatMap((message) => message.attachments || []).slice(0, 8);

  return (
    <aside className="vx-details" aria-label="Conversation details">
      <div className="vx-details-header"><h2>Details</h2><button type="button" className="vx-icon" onClick={onClose} aria-label="Close details"><X size={21} aria-hidden="true" /></button></div>
      <div className="vx-details-profile">
        <Avatar name={name} src={recipient?.avatarUrl || conversation?.avatarUrl} size="lg" />
        <h3>{name}</h3>
        {recipient?.username && <p>@{recipient.username}</p>}
        {recipient?.bio && <p>{recipient.bio}</p>}
      </div>
      <section className="vx-details-files">
        <h3>Recent shared files</h3>
        {attachments.length === 0 ? <p>No files in the loaded messages.</p> : attachments.map((attachment, index) => (
          <MessageAttachment key={attachment.id || attachment.url || `${attachment.filename}-${index}`} attachment={attachment} />
        ))}
      </section>
    </aside>
  );
}
