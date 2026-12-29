import { BarChart3, Bookmark, Flag, PanelRight, Phone, Settings, Video } from 'lucide-react';
import { Avatar } from '../ui/Avatar';
import { formatLastSeen } from '../../lib/formatters.js';

export function ChatHeader({ conversation, recipient, onReportUser, onReportConversation, onToggleDetails, detailsOpen, onGroupSettings, onOpenSaved, onStartCall, callDisabled, onOpenPolls }) {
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
      {onStartCall && <>
        <button type="button" className="vx-tool" aria-label="Start voice call" title="Start voice call"
          disabled={callDisabled} onClick={() => onStartCall('audio')}><Phone size={18} /></button>
        <button type="button" className="vx-tool" aria-label="Start video call" title="Start video call"
          disabled={callDisabled} onClick={() => onStartCall('video')}><Video size={18} /></button>
      </>}
      {onOpenPolls && <button type="button" className="vx-tool" aria-label="Channel polls" onClick={onOpenPolls}><BarChart3 size={18} /></button>}
      {onOpenSaved && <button type="button" className="vx-tool" aria-label="Saved messages" onClick={onOpenSaved}><Bookmark size={18} /></button>}
      {report && <button type="button" className="vx-tool" aria-label="Report" onClick={report}><Flag size={17} /></button>}
      {conversation?.id && <button type="button" className="vx-tool" aria-label="Conversation details" aria-expanded={detailsOpen} onClick={onToggleDetails}><PanelRight size={18} /></button>}
    </header>
  );
}
