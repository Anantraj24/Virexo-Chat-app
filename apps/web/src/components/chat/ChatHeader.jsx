import { Bookmark, Flag, PanelRight, Settings } from 'lucide-react';
import { Avatar } from '../ui/Avatar';

export function ChatHeader({ conversation, recipient, formatLastSeen, onReportUser, onReportConversation, onToggleDetails, detailsOpen, onGroupSettings, onOpenSaved }) {
  const direct = conversation?.type === 'direct';
  const title = direct ? recipient?.displayName || recipient?.username || 'Direct message' : conversation?.name || 'Conversation';
  const count = conversation?.members?.length;
  const subtitle = direct ? (recipient?.status === 'online' ? 'Online' : recipient?.lastSeen ? formatLastSeen(recipient.lastSeen) : null)
    : count != null ? `${count} ${count === 1 ? 'member' : 'members'}` : null;
  const report = direct ? recipient?.id && onReportUser : conversation?.id && onReportConversation;
  return (
    <header className="vx-chat-head">
      <Avatar name={title} src={recipient?.avatarUrl} status={recipient?.status} size="md" />
      <div className="vx-chat-title"><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
      {!direct && conversation?.id && onGroupSettings && <button type="button" className="vx-tool" aria-label="Group settings" onClick={onGroupSettings}><Settings size={18} /></button>}
      {onOpenSaved && <button type="button" className="vx-tool" aria-label="Saved messages" onClick={onOpenSaved}><Bookmark size={18} /></button>}
      {report && <button type="button" className="vx-tool" aria-label="Report" onClick={report}><Flag size={17} /></button>}
      {conversation?.id && <button type="button" className="vx-tool" aria-label="Conversation details" aria-expanded={detailsOpen} onClick={onToggleDetails}><PanelRight size={18} /></button>}
    </header>
  );
}
