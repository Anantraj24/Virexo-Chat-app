import { useRef, useEffect, useCallback, useMemo, memo, useState } from 'react';
import { ArrowUp, MessagesSquare } from 'lucide-react';
import { Skeleton } from '../ui/Skeleton';
import { EmptyState } from '../ui/EmptyState';
import { Avatar } from '../ui/Avatar';
import { MessageStatus } from './MessageStatus';
import { DateSeparator } from './DateSeparator';
import { MessageActionMenu } from './MessageActionMenu';
import { FileText, Download } from 'lucide-react';
import { cn } from '../../lib/utils';
import { getAttachmentAccess } from '../../api/mediaApi';

function isSameDay(date1, date2) {
  return date1.toDateString() === date2.toDateString();
}

function shouldShowDateSeparator(currentMsg, prevMsg) {
  if (!prevMsg) return true;
  const currentDate = new Date(currentMsg.createdAt);
  const prevDate = new Date(prevMsg.createdAt);
  return !isSameDay(currentDate, prevDate);
}

function formatReplyPreview(message, messagesById) {
  const replyId = message.replyToId || message.replyTo;
  if (!replyId) return null;
  const replyMessage = messagesById.get(replyId);
  if (!replyMessage) return null;
  const sender = replyMessage.sender || (typeof replyMessage.senderId === 'object' ? replyMessage.senderId : null) || { username: 'Unknown', displayName: 'Unknown' };
  const content = replyMessage.isDeleted ? '[This message was deleted]' : (replyMessage.content || '[Attachment]');
  return { senderName: sender.displayName || sender.username, content: content.substring(0, 60) };
}

export const MessageAttachment = memo(({ attachment }) => {
  const [access, setAccess] = useState(null);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState(null);
  const id = attachment?.id;
  const protectedFile = attachment?.url?.startsWith('private:v1:');
  const container = useRef(null);
  const requestRef = useRef(null);
  const load = useCallback(async () => {
    if (!id) return null;
    if (!requestRef.current) {
      requestRef.current = getAttachmentAccess(id)
        .then(({ data }) => data)
        .finally(() => { requestRef.current = null; });
    }
    return requestRef.current;
  }, [id]);

  useEffect(() => {
    if (!protectedFile || attachment?.type !== 'image' || !id || !container.current) return;
    let mounted = true;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) {
        observer.disconnect();
        load().then((value) => { if (mounted) setAccess(value); }).catch(() => {});
      }
    }, { rootMargin: '140px' });
    observer.observe(container.current);
    return () => { mounted = false; observer.disconnect(); };
  }, [id, protectedFile, attachment?.type, load]);

  if (!attachment) return null;
  const filename = attachment.filename || 'Attachment';
  // Legacy public CDN links remain readable but were not private; avoid arbitrary legacy destinations.
  const legacy = /^https:\/\/res\.cloudinary\.com\//i.test(attachment.url || '') ? attachment.url : null;
  const preview = protectedFile ? access?.url : legacy;

  const open = async () => {
    if (opening || !id) return;
    setOpening(true);
    setError(null);
    try {
      const active = access?.expiresAt > Date.now()/1000 + 10 ? access : await load();
      setAccess(active);
      if (attachment.type === 'document') {
        const link = document.createElement('a');
        link.href = active.url;
        link.rel = 'noopener noreferrer';
        link.referrerPolicy = 'no-referrer';
        link.download = filename;
        link.click();
      }
    } catch (err) {
      setAccess(null);
      setError(err.message || 'This file is unavailable');
    } finally { setOpening(false); }
  };

  return (
    <div ref={container} className="mt-2.5 max-w-sm overflow-hidden rounded-xl border border-current/15 bg-black/5">
      {preview && attachment.type === 'image' && (
        <img src={preview} alt={filename} loading="lazy" referrerPolicy="no-referrer" className="max-h-64 w-full object-contain" onError={() => { if (protectedFile) setAccess(null); }} />
      )}
      {preview && attachment.type === 'video' && (
        <video src={preview} controls preload="metadata" className="max-h-64 w-full" aria-label={filename} onError={() => { if (protectedFile) setAccess(null); }} />
      )}
      {preview && attachment.type === 'audio' && (
        <audio src={preview} controls preload="metadata" className="w-full" aria-label={filename} onError={() => { if (protectedFile) setAccess(null); }} />
      )}
      <div className="flex items-center gap-2 px-3 py-2 text-xs">
        <FileText className="size-4 shrink-0" aria-hidden="true"/>
        <span className="min-w-0 flex-1 truncate" title={filename}>{filename}</span>
        {protectedFile && (attachment.type === 'document' || !preview) && (
          <button type="button" onClick={open} disabled={opening} className="inline-flex min-h-8 items-center gap-1 rounded-md border border-current/20 px-2 font-medium" aria-label={`Open ${filename}`}>
            <Download className="size-3.5" aria-hidden="true"/>{opening ? 'Opening…' : 'Open'}
          </button>
        )}
        {!protectedFile && legacy && attachment.type === 'document' && (
          <a href={legacy} target="_blank" rel="noopener noreferrer" className="underline" aria-label={`Open ${filename}`}>Open</a>
        )}
      </div>
      {error && <p className="px-3 pb-2 text-xs" role="alert">{error}</p>}
    </div>
  );
});

MessageAttachment.displayName = 'MessageAttachment';

const MessageItem = memo(({
  message,
  isSelf,
  formatTime,
  currentUser,
  messagesById,
  onEdit,
  onDelete,
  onDeleteForEveryone,
  onReply,
  onPin,
  onUnpin,
  onReaction,
  onForward,
  onReport,
}) => {
  const sender = message.sender || (typeof message.senderId === 'object' ? message.senderId : null) || { username: 'User', displayName: 'User' };
  const timeStr = formatTime(message.createdAt);
  const replyPreview = formatReplyPreview(message, messagesById);

  const reactionSummary = useMemo(() => {
    if (!message.reactions || !Array.isArray(message.reactions)) return [];
    const counts = {};
    message.reactions.forEach((r) => {
      counts[r.emoji] = (counts[r.emoji] || 0) + 1;
    });
    return Object.entries(counts).map(([emoji, count]) => ({ emoji, count }));
  }, [message.reactions]);

  const senderDisplayName = sender.displayName || sender.username || 'User';

  return (
    <div className={cn('group flex flex-col my-3 px-4 sm:px-6', isSelf ? 'items-end' : 'items-start')}>
      {/* Sender Header row above bubble matching screenshot */}
      <div className={cn('flex items-center space-x-2 mb-1 text-[11px]', isSelf ? 'flex-row-reverse space-x-reverse' : 'flex-row')}>
        <Avatar
          name={senderDisplayName}
          src={sender.avatarUrl}
          size="xs"
          className="w-6 h-6 text-[10px]"
        />
        <span className="font-semibold text-slate-700 dark:text-zinc-300">
          {senderDisplayName}
        </span>
        <span className="text-slate-400 dark:text-zinc-400 text-[10px]">
          {timeStr}
        </span>
        {isSelf && (
          <span className="ml-1">
            <MessageStatus status={message.status || 'sent'} />
          </span>
        )}
      </div>

      {/* Message Bubble Container */}
      <div className="relative max-w-[85%] sm:max-w-[70%]">
        <div
          className={cn(
            'vx-message-shell px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed select-text shadow-xs relative',
            isSelf ? 'rounded-tr-sm' : 'rounded-tl-sm'
          )}
          data-own={isSelf}
        >
          {/* Reply Context */}
          {replyPreview && (
            <div className="text-[11px] px-2.5 py-1.5 rounded-lg border-l-3 border-indigo-500 bg-white/60 dark:bg-black/20 mb-2">
              <span className="font-semibold text-indigo-600 dark:text-indigo-400 block">{replyPreview.senderName}</span>
              <span className="text-slate-600 dark:text-zinc-400 line-clamp-1">{replyPreview.content}</span>
            </div>
          )}

          {/* Main Message Text */}
          <div className="whitespace-pre-wrap wrap-anywhere">
            {message.content && (
              <span className={cn(message.isDeleted && 'italic text-slate-400 dark:text-zinc-400')}>
                {message.content}
              </span>
            )}

            {!message.isDeleted && message.attachments?.map((att) => (
              <MessageAttachment key={att.id || att.url || att.filename} attachment={att} />
            ))}
          </div>

          {/* Edited indicator */}
          {message.isEdited && (
            <span className="text-[10px] text-slate-400 dark:text-zinc-400 ml-1.5">(edited)</span>
          )}

          {message.isPinned && (
            <span className="text-[10px] text-amber-500 ml-1.5" title="Pinned message">📌</span>
          )}

          {/* Emoji Reactions Badge */}
          {reactionSummary.length > 0 && (
            <div className="absolute -bottom-2.5 right-3 bg-white dark:bg-zinc-800 border border-slate-200 dark:border-zinc-700 rounded-full px-2 py-0.5 text-[10px] shadow-xs flex items-center space-x-1">
              {reactionSummary.map((r) => (
                <span key={r.emoji} className="flex items-center space-x-0.5">
                  <span>{r.emoji}</span>
                  {r.count > 1 && <span className="font-medium text-slate-500">{r.count}</span>}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Hover Action Menu */}
        <div className={cn(
          'vx-message-actions absolute top-1 transition-opacity z-10',
          isSelf ? '-left-8' : '-right-8'
        )}>
          <MessageActionMenu
            message={message}
            currentUser={currentUser}
            onEdit={() => onEdit?.(message.id)}
            onDelete={() => onDelete?.(message.id)}
            onDeleteForEveryone={() => onDeleteForEveryone?.(message.id)}
            onReply={() => onReply?.(message)}
            onPin={() => onPin?.(message.id)}
            onUnpin={() => onUnpin?.(message.id)}
            onReaction={(emoji) => onReaction?.(message.id, emoji)}
            onForward={() => onForward?.(message)}
            onReport={() => onReport?.(message)}
          />
        </div>
      </div>
    </div>
  );
});

MessageItem.displayName = 'MessageItem';

export function MessageList({
  messages,
  loading,
  loadingMore,
  loadError,
  pagination,
  onLoadEarlier,
  onRetry,
  formatDateSeparator,
  formatTime,
  currentUser,
  containerRef,
  onScroll,
  messagesEndRef,
  onEdit,
  onDelete,
  onDeleteForEveryone,
  onReply,
  onPin,
  onUnpin,
  onReaction,
  onForward,
  onReport,
}) {
  const scrollContainerRef = useRef(null);
  const [announcement, setAnnouncement] = useState('');
  const messagesById = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);

  useEffect(() => {
    if (messages.length > 0) {
      const latestMsg = messages[messages.length - 1];
      const latestSenderId = latestMsg.sender?.id || (typeof latestMsg.senderId === 'object' ? latestMsg.senderId?.id : latestMsg.senderId);
      const isSelf = currentUser && latestSenderId === currentUser.id;
      if (!isSelf && latestMsg.content) {
        setAnnouncement(`New message from ${latestMsg.sender?.displayName || latestMsg.sender?.username || 'someone'}: ${latestMsg.content.substring(0, 50)}`);
      }
    }
  }, [messages, currentUser]);

  const handleContainerRef = useCallback((node) => {
    scrollContainerRef.current = node;
    if (containerRef) {
      containerRef.current = node;
    }
  }, [containerRef]);

  if (loading) {
    return (
      <div className="vx-timeline flex-1 p-6 space-y-4 overflow-y-auto" role="status" aria-label="Loading messages">
        <Skeleton className="h-10 w-48 rounded-2xl" />
        <Skeleton className="h-14 w-72 rounded-2xl ml-auto" />
        <Skeleton className="h-12 w-64 rounded-2xl" />
        <Skeleton className="h-10 w-40 rounded-2xl ml-auto" />
      </div>
    );
  }

  if (loadError && messages.length === 0) {
    return (
      <div className="vx-timeline flex-1 flex items-center justify-center p-6" role="alert">
        <EmptyState
          title="Failed to load messages"
          description={loadError}
          action={<button type="button" className="vx-secondary" onClick={onRetry || (() => window.location.reload())}>Try again</button>}
        />
      </div>
    );
  }

  return (
    <div
      ref={handleContainerRef}
      onScroll={onScroll}
      className="vx-timeline flex flex-col flex-1 overflow-y-auto relative py-4" aria-label="Message history"
    >
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {(pagination?.hasNextPage || pagination?.hasMore) && (
        <div className="flex justify-center py-2">
          <button
            onClick={onLoadEarlier}
            disabled={loadingMore}
            className="flex items-center space-x-1.5 px-3 py-1 bg-slate-100 dark:bg-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 text-slate-600 dark:text-zinc-300 rounded-full text-xs font-medium transition cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            <span>{loadingMore ? 'Loading earlier messages...' : 'Load earlier messages'}</span>
          </button>
        </div>
      )}

      {loadError && <p role="alert" className="text-center px-4 text-sm">{loadError}</p>}

      {messages.length === 0 &&
        <div className="vx-timeline-empty">
          <MessagesSquare size={29} aria-hidden="true" />
          <h2>No messages yet</h2>
          <p>Send the first message when you’re ready.</p>
        </div>
      }

      {messages.map((msg, index) => {
        const prevMsg = index > 0 ? messages[index - 1] : null;
        const showSeparator = shouldShowDateSeparator(msg, prevMsg);
        const msgSenderId = msg.sender?.id || (typeof msg.senderId === 'object' ? msg.senderId?.id : msg.senderId);
        const isSelf = currentUser && msgSenderId === currentUser.id;

        return (
          <div key={msg.id || index}>
            {showSeparator && (
              <DateSeparator date={msg.createdAt} formatDate={formatDateSeparator} />
            )}
            <MessageItem
              message={msg}
              isSelf={isSelf}
              formatTime={formatTime}
              currentUser={currentUser}
              messagesById={messagesById}
              onEdit={onEdit}
              onDelete={onDelete}
              onDeleteForEveryone={onDeleteForEveryone}
              onReply={onReply}
              onPin={onPin}
              onUnpin={onUnpin}
              onReaction={onReaction}
              onForward={onForward}
              onReport={onReport}
            />
          </div>
        );
      })}

      <div ref={messagesEndRef} />
    </div>
  );
}