import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Search, SquarePen, UsersRound } from 'lucide-react';
import { Avatar } from '../ui/Avatar';
import { useSocketStore } from '../../store/useSocketStore';
import { formatTime } from '../../lib/formatters';

function getRecipient(conversation, currentUserId) {
  const member = conversation.members?.find((item) => (item.user?.id ?? item.userId?.id ?? item.userId) !== currentUserId);
  return member?.user ?? (typeof member?.userId === 'object' ? member.userId : null);
}

export function ConversationList({ conversations = [], currentUserId, loading, error, onRetry, onNewChat, onNewGroup }) {
  const unreadCounts = useSocketStore((state) => state.unreadCounts);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('All');
  const query = search.trim().toLowerCase();

  const visible = conversations.map((conversation) => {
    const direct = conversation.type === 'direct';
    const recipient = direct ? getRecipient(conversation, currentUserId) : null;
    const name = direct ? recipient?.displayName || recipient?.username || 'Direct message' : conversation.name || 'Group';
    const last = conversation.lastMessage;
    return { ...conversation, direct, name, recipient, snippet: last?.isDeleted ? 'Message deleted' : last?.content || (last ? 'Attachment' : 'No messages yet'),
      timestamp: last?.createdAt ?? conversation.updatedAt, unread: unreadCounts[conversation.id] ?? conversation.unreadCount ?? 0 };
  }).filter((item) => (filter === 'All' || (filter === 'Unread' ? item.unread > 0 : !item.direct)) &&
    (!query || (item.name + ' ' + item.snippet).toLowerCase().includes(query)));

  return (
    <div className="vx-inbox-content">
      <div className="vx-inbox-heading">
        <h1>Chats</h1>
        <button type="button" className="vx-tool" aria-label="New group" onClick={onNewGroup}><UsersRound size={18} /></button>
        <button type="button" className="vx-tool vx-accent" aria-label="New chat" onClick={onNewChat}><SquarePen size={18} /></button>
      </div>
      <label className="vx-search"><Search size={16} aria-hidden="true" /><input aria-label="Filter chats" placeholder="Filter chats" type="search" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
      <div className="vx-filters" aria-label="Filter conversations">{['All', 'Unread', 'Groups'].map((label) =>
        <button type="button" key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}</div>
      <nav className="vx-conversations" aria-label="Conversations" aria-busy={loading}>
        {loading && visible.length === 0 && <div className="vx-list-state" role="status">Loading chats…</div>}
        {error && <div className="vx-list-state" role="status">Couldn’t load chats. <button type="button" onClick={onRetry}>Retry</button></div>}
        {!loading && !error && visible.length === 0 && <div className="vx-list-state">{query || filter !== 'All' ? 'No matching chats.' : 'No chats yet. Start a conversation.'}</div>}
        {visible.map((item) => <NavLink className="vx-conversation" key={item.id} to={`/${item.direct ? 'dms' : 'channels'}/${item.id}`}>
          <Avatar name={item.name} src={item.recipient?.avatarUrl} size="md" />
          <div className="vx-conversation-copy"><strong>{item.name}</strong><span>{item.snippet}</span></div>
          <div className="vx-conversation-meta">{item.timestamp && <time dateTime={item.timestamp}>{formatTime(item.timestamp)}</time>}
            {item.unread > 0 && <span className="vx-unread" aria-label={`${item.unread} unread`}>{item.unread > 99 ? '99+' : item.unread}</span>}</div>
        </NavLink>)}
      </nav>
    </div>
  );
}
