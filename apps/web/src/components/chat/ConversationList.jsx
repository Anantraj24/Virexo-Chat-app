import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Search, SquarePen, UsersRound, MessagesSquare, Paperclip } from 'lucide-react';
import { Avatar } from '../ui/Avatar';
import { useSocketStore } from '../../store/useSocketStore';

function describe(conv, userId) {
  const isDirect = conv.type === 'direct';
  const member = isDirect ? conv.members?.find((entry) => {
    const memberId = entry.user?.id || entry.userId?.id || entry.userId;
    return memberId != null && String(memberId) !== String(userId);
  }) : null;
  const person = member?.user || (typeof member?.userId === 'object' ? member.userId : null);
  return {
    name: isDirect ? person?.displayName || person?.username || 'Direct message' : conv.name || 'Group chat',
    person,
    isDirect,
    date: conv.lastMessage?.createdAt || conv.updatedAt || conv.createdAt,
  };
}

function formatTime(value) {
  if (!value || Number.isNaN(Date.parse(value))) return '';
  const day = new Date(value);
  return day.toDateString() === new Date().toDateString()
    ? new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: 'numeric' }).format(day)
    : new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(day);
}

const filters = [['all', 'All'], ['direct', 'Direct'], ['groups', 'Groups']];

export function ConversationList({ conversations = [], currentUserId, loading, error, onRetry, onNewChat, onNewGroup, hasMore, moreLoading, pageError, onLoadMore }) {
  const unreadCounts = useSocketStore((state) => state.unreadCounts);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const query = search.trim().toLocaleLowerCase();
  const items = conversations.map((conversation) => ({ conversation, ...describe(conversation, currentUserId) }))
    .filter(({ isDirect, name, person }) => (filter === 'all' || (filter === 'direct' ? isDirect : !isDirect))
      && (!query || name.toLocaleLowerCase().includes(query) || person?.username?.toLocaleLowerCase().includes(query)))
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0));

  return (
    <aside className="vx-inbox" aria-label="Chat list">
      <div className="vx-inbox-head">
        <div className="vx-inbox-title">
          <div><span className="vx-overline">YOUR INBOX</span><h2>Chats</h2></div>
          <div className="vx-inbox-actions">
            <button type="button" className="vx-icon" onClick={onNewGroup} aria-label="Create a group"><UsersRound size={20} aria-hidden="true" /></button>
            <button type="button" className="vx-icon vx-icon-primary" onClick={onNewChat} aria-label="New message"><SquarePen size={19} aria-hidden="true" /></button>
          </div>
        </div>
        <label className="vx-filter-search"><Search size={18} aria-hidden="true" /><span className="sr-only">Find a chat</span>
          <input type="search" placeholder="Find a chat" value={search} onChange={(event) => setSearch(event.target.value)} />
        </label>
        <div className="vx-filters" aria-label="Filter conversations">
          {filters.map(([key, title]) => <button type="button" key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{title}</button>)}
        </div>
      </div>
      <nav className="vx-chat-list" aria-label="Conversations" aria-busy={loading}>
        {loading && items.length === 0 ? (
          <div role="status" className="vx-list-empty">Loading chats…</div>
        ) : error ? (
          <div role="alert" className="vx-list-empty">{error}<button type="button" className="vx-secondary" onClick={onRetry}>Try again</button></div>
        ) : items.length === 0 ? (
          <div className="vx-list-empty"><MessagesSquare size={26} aria-hidden="true" />
            <p>{query || filter !== 'all' ? 'No chats match this view.' : 'No conversations yet.'}</p>
            {!query && filter === 'all' && <button type="button" className="vx-secondary" onClick={onNewChat}>Start a chat</button>}
          </div>
        ) : items.map(({ conversation, name, person, isDirect, date }) => {
          const unread = unreadCounts[conversation.id] ?? conversation.unreadCount ?? 0;
          const message = conversation.lastMessage;
          const attachment = (message?.attachmentCount ?? message?.attachments?.length ?? 0) > 0;
          const preview = message?.isDeleted ? 'Message deleted' : message?.content || (attachment ? 'Attachment' : 'No messages yet');
          return (
            <NavLink key={conversation.id} className="vx-chat-row" to={isDirect ? `/dms/${conversation.id}` : `/channels/${conversation.id}`}>
              <Avatar name={name} src={person?.avatarUrl || conversation.avatarUrl} size="md" />
              <span className="vx-chat-row-content"><strong>{name}</strong><span>{attachment && <Paperclip size={13} aria-hidden="true" />}{preview}</span></span>
              <span className="vx-chat-meta">{date && <time dateTime={date}>{formatTime(date)}</time>}{unread > 0 && <b aria-label={`${unread} unread`}>{unread > 99 ? '99+' : unread}</b>}</span>
            </NavLink>
          );
        })}
        {pageError && <p role="alert" className="vx-list-empty">{pageError}</p>}
        {hasMore && !error && <button type="button" className="vx-secondary vx-load-more" onClick={onLoadMore} disabled={moreLoading}>{moreLoading ? 'Loading older chats…' : 'Load older chats'}</button>}
      </nav>
    </aside>
  );
}
