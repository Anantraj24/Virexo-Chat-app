import { useChat } from '../hooks/useChat';
import { ChatHeader } from './chat/ChatHeader';
import { MessageList } from './chat/MessageList';
import { MessageComposer } from './chat/MessageComposer';
import { TypingIndicator } from './chat/TypingIndicator';
import { ForwardMessageModal } from './chat/ForwardMessageModal';
import { ContactDetailsSidebar } from './chat/ContactDetailsSidebar';
import { ReportModal } from './modals/ReportModal';
import { useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { useState } from 'react';

export function ChatLayout() {
  const { id } = useParams();
  const { showGroupSettings, online } = useOutletContext() ?? {};
  const [searchParams] = useSearchParams();
  const jumpTo = searchParams.get('jumpTo');
  const [reportTarget, setReportTarget] = useState(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  
  const chat = useChat(id, jumpTo);

  return (
    <div className="vx-chat">
      {/* Center Chat Timeline Column */}
      <div className="vx-chat-flow">
        <ChatHeader
          conversation={chat.conversation}
          recipient={chat.getRecipient()}
          formatLastSeen={chat.formatLastSeen}
          onReportUser={() => setReportTarget({ type: 'user', id: chat.getRecipient()?.id, name: chat.getRecipient()?.username })}
          onReportConversation={() => setReportTarget({ type: 'conversation', id: chat.conversation?.id, name: chat.conversation?.name })}
          onToggleDetails={() => setDetailsOpen((prev) => !prev)}
          detailsOpen={detailsOpen}
          onGroupSettings={showGroupSettings && (() => showGroupSettings(chat.conversation))}
        />

        <MessageList
          messages={chat.messages}
          loading={chat.loading}
          loadingMore={chat.loadingMore}
          loadError={chat.loadError || chat.error}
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
          onPin={chat.handlePinMessage}
          onUnpin={chat.handleUnpinMessage}
          onReaction={chat.handleAddReaction}
          onForward={(msg) => chat.setForwardingMessage(msg)}
          onReport={(msg) => setReportTarget({ type: 'message', id: msg.id, name: 'this message' })}
        />

        <TypingIndicator typingUsers={chat.typingUsers} />

        <MessageComposer
          inputText={chat.inputText}
          onInputChange={chat.handleInputChange}
          onSend={chat.handleSendMessage}
          sending={chat.sending}
          disabled={!chat.conversation || online === false}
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
        />
      </div>

      {/* Right Column: Contact Details Sidebar matching screenshot */}
      <ContactDetailsSidebar
        isOpen={detailsOpen}
        onClose={() => setDetailsOpen(false)}
        recipient={chat.getRecipient()}
        conversation={chat.conversation}
        messages={chat.messages}
      />

      <ForwardMessageModal
        isOpen={!!chat.forwardingMessage}
        onClose={() => chat.setForwardingMessage(null)}
        message={chat.forwardingMessage}
      />

      <ReportModal
        isOpen={!!reportTarget}
        onClose={() => setReportTarget(null)}
        targetType={reportTarget?.type}
        targetId={reportTarget?.id}
        targetName={reportTarget?.name}
      />
    </div>
  );
}