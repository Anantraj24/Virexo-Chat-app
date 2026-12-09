import { ArrowLeft, PanelRight, MoreHorizontal } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Avatar } from '../ui/Avatar';
import { Dropdown } from '../ui/Dropdown';

export function ChatHeader({ conversation, recipient, formatLastSeen, onReportUser, onReportConversation, onToggleDetails, detailsOpen }) {
  const direct = conversation?.type === 'direct';
  const title = direct ? recipient?.displayName || recipient?.username || 'Direct message' : conversation?.name || 'Conversation';
  const memberCount = conversation?.members?.length;
  const subtitle = direct
    ? recipient?.status === 'online' ? 'Online' : recipient?.lastSeen ? formatLastSeen(recipient.lastSeen) : 'Direct message'
    : memberCount ? `${memberCount} ${memberCount === 1 ? 'member' : 'members'}` : conversation ? 'Group chat' : '';

  return (
    <header className="vx-chat-header">
      <Link to="/" className="vx-icon vx-chat-back" aria-label="Back to chats"><ArrowLeft size={22} aria-hidden="true" /></Link>
      <Avatar name={title} src={recipient?.avatarUrl || conversation?.avatarUrl} status={direct ? recipient?.status : undefined} size="md" />
      <div className="vx-chat-heading"><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>
      {conversation && (
        <div className="vx-chat-header-actions">
          <button type="button" onClick={onToggleDetails} aria-label="Conversation details" aria-expanded={detailsOpen} className="vx-icon" data-active={detailsOpen}><PanelRight size={20} aria-hidden="true" /></button>
          {(!direct || recipient?.id) && (
            <Dropdown trigger={<button type="button" aria-label="Conversation options" className="vx-icon"><MoreHorizontal size={20} aria-hidden="true" /></button>}
              items={[{ label: direct ? 'Report user' : 'Report conversation', danger: true, onClick: direct ? onReportUser : onReportConversation }]} />
          )}
        </div>
      )}
    </header>
  );
}
