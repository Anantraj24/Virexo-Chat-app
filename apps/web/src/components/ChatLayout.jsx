import { canPostInConversation } from '@virexo/shared';
import { CommunityPollDialog } from './chat/CommunityPollDialog.jsx';
import { ThreadDialog } from './chat/ThreadDialog.jsx';
import { SavedMessagesDialog } from './chat/SavedMessagesDialog';
import { saveMessageRequest } from '../api/messageApi';
import { useChat } from '../hooks/useChat';
import { ChatHeader } from './chat/ChatHeader';
import { MessageList } from './chat/MessageList';
import { MessageComposer } from './chat/MessageComposer';
import { SyncedDraftControls } from './chat/SyncedDraftControls';
import { TypingIndicator } from './chat/TypingIndicator';
import { ForwardMessageModal } from './chat/ForwardMessageModal';
import { ContactDetailsSidebar } from './chat/ContactDetailsSidebar';
import { ReportModal } from './modals/ReportModal';
import { useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { getDirectPresenceRequest } from '../api/conversationApi';

export function ChatLayout() {
  const { id } = useParams();
  const { showGroupSettings, online, startCall, callBusy } = useOutletContext() ?? {};
  const [searchParams] = useSearchParams();
  const jumpTo = searchParams.get('jumpTo');
  const [reportTarget, setReportTarget] = useState(null);
  const [pollsOpen, setPollsOpen] = useState(false);
  const [threadRoot, setThreadRoot] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  
  const [savedAccount, setSavedAccount] = useState(null);
  const [saveNotice, setSaveNotice] = useState(null);
  const chat = useChat(id, jumpTo, { online: online !== false });
  const [presence, setPresence] = useState(null);
  const direct = chat.conversation?.id === id && chat.conversation?.type === 'direct';
  const accountId = chat.currentUser?.id;
  useEffect(() => setReportTarget(null), [accountId, id]);
  const openReport = (target) => setReportTarget({ ...target, accountId, roomId: id });


  useEffect(() => {
    setPresence(null);
    if (!id || !direct || !accountId || online === false) return;
    const abort = new AbortController();
    let timer;
    async function refresh() {
      try {
        const response = await getDirectPresenceRequest(id, abort.signal);
        if (!abort.signal.aborted) setPresence({ ...response.data, id, accountId });
      } catch {
        if (!abort.signal.aborted) setPresence({ id, accountId, status: null, lastSeen: null });
      } finally {
        if (!abort.signal.aborted) timer = setTimeout(refresh, 15000);
      }
    }
    void refresh();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [id, direct, online, accountId]);

  const savedEnabled = Boolean(accountId) && online !== false && import.meta.env.VITE_SAVED_MESSAGES_ENABLED === 'true';
  async function saveMessage(messageId) {
    setSaveNotice(null);
    try {
      await saveMessageRequest(messageId);
      setSaveNotice({ accountId, id, text: 'Message saved.' });
    } catch {
      setSaveNotice({ accountId, id, text: 'Could not save this message. Try again.' });
    }
  }
  const peer = chat.getRecipient();
  const snapshot = direct && presence?.id === id && presence?.accountId === accountId && online !== false ? presence : null;
  const memberRole = chat.conversation?.members?.find((member) =>
    (member.user?.id ?? member.userId?.id ?? member.userId) === chat.currentUser?.id)?.role;
  const restricted = chat.conversation?.announcementOnly === true && !canPostInConversation(chat.conversation, memberRole);
  const threads = import.meta.env.VITE_COMMUNITIES_ENABLED === 'true' && Boolean(chat.conversation?.communityId) && online !== false;
  const recipient = peer && { ...peer, status: snapshot?.status, lastSeen: snapshot?.lastSeen };

  return (
    <div className="vx-chat">
      {threads && pollsOpen && <CommunityPollDialog key={`${accountId}:${id}`} id={id} currentUserId={accountId}
        canPost={!restricted} canManage={memberRole === 'owner' || memberRole === 'admin'} onClose={() => setPollsOpen(false)} />}
      {threads && threadRoot && <ThreadDialog key={`${accountId}:${id}:${threadRoot}`} conversationId={id} messageId={threadRoot}
        onClose={() => setThreadRoot(null)}
        onReply={restricted ? undefined : (message) => { chat.setReplyingTo(message); setThreadRoot(null); }} />}
      {/* Center Chat Timeline Column */}
      <div className="vx-chat-flow">
        <ChatHeader
          conversation={chat.conversation}
          recipient={recipient}
          onReportUser={() => openReport({ type: 'user', id: chat.getRecipient()?.id, name: chat.getRecipient()?.username })}
          onReportConversation={() => openReport({ type: 'conversation', id: chat.conversation?.id, name: chat.conversation?.name })}
          onToggleDetails={() => setDetailsOpen((prev) => !prev)}
          detailsOpen={detailsOpen}
          onStartCall={direct && startCall ? (kind) => startCall(id, kind) : undefined}
          callDisabled={online === false || callBusy}
          onOpenPolls={threads ? () => setPollsOpen(true) : undefined}
          onOpenSaved={savedEnabled ? () => setSavedAccount(accountId) : undefined}
          onGroupSettings={showGroupSettings && (() => showGroupSettings(chat.conversation))}
        />

        {chat.cachedHistory ? (
          <section className="space-y-3 overflow-auto px-4 py-3" aria-label="Saved recent text">
            <p role="status">Showing recent saved text. Attachments and message actions are unavailable until this chat reconnects.</p>
            <button type="button" className="min-h-11 underline" onClick={() => void chat.reloadConversation()}>Refresh conversation</button>
            <ol className="space-y-2">{chat.cachedHistory.map((item) => (
              <li key={item.id} className="break-words border-b pb-2">
                <strong>{item.sender.displayName || item.sender.username || 'Member'}</strong>
                <p>{item.isDeleted ? '[This message was deleted]' : item.content}</p>
              </li>
            ))}</ol>
          </section>
        ) : <MessageList
          messages={chat.messages}
          loading={chat.loading}
          loadingMore={chat.loadingMore}
          loadError={chat.loadError || chat.error}
          onRetryLoad={chat.reloadConversation}
          pagination={chat.pagination}
          onLoadEarlier={chat.handleLoadEarlier}
          formatDateSeparator={chat.formatDateSeparator}
          formatTime={chat.formatTime}
          currentUser={chat.currentUser}
          containerRef={chat.containerRef}
          onScroll={chat.handleScroll}
          messagesEndRef={chat.messagesEndRef}
          onEdit={chat.handleEditMessage}
          onDelete={chat.handleDeleteMessage}
          onDeleteForEveryone={chat.handleDeleteForEveryone}
          onReply={(msg) => chat.setReplyingTo(msg)}
          onThread={threads ? (msg) => setThreadRoot(msg.id) : undefined}
          onPin={chat.handlePinMessage}
          onUnpin={chat.handleUnpinMessage}
          onReaction={chat.handleAddReaction}
          onSave={savedEnabled ? saveMessage : undefined}
          onForward={(msg) => chat.setForwardingMessage(msg)}
          onReport={(msg) => openReport({ type: 'message', id: msg.id, name: 'this message' })}
        />}

        {saveNotice?.accountId === accountId && saveNotice?.id === id && <p role="status" className="px-3">{saveNotice.text}</p>}
        <TypingIndicator typingUsers={chat.typingUsers} />

        {import.meta.env.VITE_DRAFT_SYNC_ENABLED === 'true' && chat.currentUser?.id && chat.conversation?.id === id && !chat.editingMessage && (
          <SyncedDraftControls key={`${chat.currentUser.id}:${id}`} accountId={chat.currentUser.id} roomId={id}
            online={online !== false} text={chat.inputText} onLoad={chat.setInputText} confirmedSend={chat.confirmedDraftSend} />
        )}
        {restricted ? <p className="px-4 py-3 text-sm" role="status">Only the owner or admins can post announcements.</p> : <MessageComposer
          inputText={chat.inputText}
          onInputChange={chat.handleInputChange}
          onSend={chat.handleSendMessage}
          sending={chat.sending}
          disabled={!chat.conversation || chat.conversation.id !== id}
          offline={online === false}
          failedMessages={chat.failedMessages}
          onRetryFailed={chat.handleRetryFailed}
          replyingTo={chat.replyingTo}
          onCancelReply={() => chat.setReplyingTo(null)}
          editingMessage={chat.editingMessage}
          onCancelEdit={chat.handleCancelEdit}
          onSubmitEdit={chat.submitEditMessage}
          pendingAttachments={chat.pendingAttachments}
          uploadAttachment={chat.uploadAttachment}
          removePendingAttachment={chat.removePendingAttachment}
          retryPendingAttachment={chat.retryPendingAttachment}
          roomKey={chat.currentUser?.id && id ? `${chat.currentUser.id}:${id}` : null}
        />}
      </div>

      {/* Right Column: Contact Details Sidebar matching screenshot */}
      <ContactDetailsSidebar
        isOpen={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        recipient={recipient}
        conversation={chat.conversation}
        messages={chat.messages}
        accountId={accountId}
        notificationPreferenceEnabled={online !== false && !chat.cachedHistory && chat.conversation?.id === id}
      />

      {savedEnabled && savedAccount === accountId && <SavedMessagesDialog key={accountId} onClose={() => setSavedAccount(null)} />}
      <ForwardMessageModal
        isOpen={!!chat.forwardingMessage}
        onClose={() => chat.setForwardingMessage(null)}
        message={chat.forwardingMessage}
      />

      <ReportModal
        isOpen={Boolean(accountId && reportTarget?.accountId === accountId && reportTarget?.roomId === id)}
        onClose={() => setReportTarget(null)}
        targetType={reportTarget?.type}
        targetId={reportTarget?.id}
        targetName={reportTarget?.name}
      />
    </div>
  );
}