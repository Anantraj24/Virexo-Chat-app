import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
import { useAuthStore } from '../store/useAuthStore';
import { useToast } from '../components/ui/Toast';
import { useSocketStore } from '../store/useSocketStore';
import { socketClientManager } from '../lib/socketClient';
import { uploadPercentage } from '../lib/uploadProgress.js';
import { useTextOutbox } from './useTextOutbox';
import { reconcileChatHistory } from '../lib/reconcileChatHistory';
import { readPrivateTextHistory, revokePrivateTextHistory, savePrivateTextHistory } from '../lib/privateHistoryCache';
import { SOCKET_EVENTS } from '@virexo/shared';
import {
  getMessageHistoryRequest,
  sendMessageRequest,
  markReadRequest,
  editMessageRequest,
  deleteMessageRequest,
  deleteMessageForEveryoneRequest,
  pinMessageRequest,
  unpinMessageRequest,
  addReactionRequest,
  removeReactionRequest,
  getMessagesAroundRequest,
} from '../api/messageApi';
import { discardPrivateDraftRequest, uploadMediaRequest } from '../api/mediaApi';
import { getConversationRequest } from '../api/conversationApi';

const PAGE_SIZE = 50;
const TYPING_TIMEOUT_MS = 2000;
const SCROLL_THRESHOLD = 100;
const historyCacheEnabled = import.meta.env.VITE_PRIVATE_TEXT_HISTORY === 'true';

function historyScope(accountId, roomId) {
  return {
    accountId, roomId,
    stillAuthorized: () => useAuthStore.getState().isAuthenticated && useAuthStore.getState().user?.id === accountId,
  };
}

function invalidateHistory(accountId, roomId) {
  if (historyCacheEnabled && accountId && roomId) void revokePrivateTextHistory({ accountId, roomId }).catch(() => {});
}

export function useChat(conversationId, jumpToMessageId = null, { online = true } = {}) {
  const { user: currentUser } = useAuthStore();
  const { addToast } = useToast();
  const typingIndicatorsMap = useSocketStore((state) => state.typingIndicators[conversationId]);
  const typingUsers = useMemo(() => {
    if (!typingIndicatorsMap) return [];
    return Object.values(typingIndicatorsMap);
  }, [typingIndicatorsMap]);

  const [conversation, setConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [cachedHistory, setCachedHistory] = useState(null);
  const previousOnline = useRef(online);
  const explicitHistory = useRef(null);
  const rememberExplicitChange = useCallback((roomId, accountId, messageId) => {
    const load = explicitHistory.current;
    if (load?.roomId === roomId && load.accountId === accountId && messageId) {
      load.changed.add(messageId);
    }
  }, []);
  const onOutboxSent = useCallback((message) => {
    setMessages((previous) => previous.some((item) => item.id === message.id) ? previous : [...previous, message]);
  }, []);
  const onOutboxError = useCallback((message) => addToast({ message, type: 'error' }), [addToast]);
  const { entries: queuedTexts, queue: queueOfflineText } = useTextOutbox({
    accountId: currentUser?.id, conversationId, online, ready: Boolean(conversationId && conversation?.id === conversationId),
    onSent: onOutboxSent, onError: onOutboxError,
  });
  const timelineMessages = useMemo(() => {
    if (!queuedTexts.length) return messages;
    const knownKeys = new Set(messages.filter((message) => message.senderId === currentUser?.id).map((message) => message.idempotencyKey));
    return [...messages, ...queuedTexts.filter((entry) => !knownKeys.has(entry.idempotencyKey)).map((entry) => ({
      ...entry,
      id: `queued-${entry.idempotencyKey}`,
      senderId: entry.accountId,
      sender: currentUser,
      createdAt: new Date(entry.queuedAt).toISOString(),
      status: 'queued',
      attachments: [],
    }))];
  }, [messages, queuedTexts, currentUser]);
  const receiptMembers = useSocketStore((state) => state.receipts[conversationId]?.members);
  const visibleMessages = useMemo(() => {
    if (!receiptMembers?.length || !currentUser?.id) return timelineMessages;
    const others = receiptMembers.filter(({ userId }) => userId !== currentUser.id);
    const newestRead = Math.max(0, ...others.map(({ lastReadAt }) => Date.parse(lastReadAt) || 0));
    const newestDelivery = Math.max(0, ...others.map(({ lastDeliveredAt }) => Date.parse(lastDeliveredAt) || 0));
    return timelineMessages.map((message) => {
      if (message.senderId !== currentUser.id || message.status === 'sending' || message.status === 'queued' || message.status === 'read') return message;
      const time = Date.parse(message.createdAt);
      if (time <= newestRead) return { ...message, status: 'read' };
      if (time <= newestDelivery && message.status !== 'delivered') return { ...message, status: 'delivered' };
      return message;
    });
  }, [timelineMessages, receiptMembers, currentUser?.id]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [inputText, setInputText] = useState('');
  const [confirmedDraftSend, setConfirmedDraftSend] = useState(null);
  const [sending, setSending] = useState(false);

  const [pagination, setPagination] = useState({ hasNextPage: false, nextCursor: null });
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(null);

  const [optimisticMessages, setOptimisticMessages] = useState([]);
  const [failedMessages, setFailedMessages] = useState([]);

  const [replyingTo, setReplyingTo] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [forwardingMessage, setForwardingMessage] = useState(null);

  const [pendingAttachments, setPendingAttachments] = useState([]);

  const activeSendRef = useRef(null);
  const uploadTasks = useRef(new Map());
  const accountIdRef = useRef(currentUser?.id);
  accountIdRef.current = currentUser?.id;

  const messagesEndRef = useRef(null);
  const containerRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const prevScrollHeightRef = useRef(0);
  const conversationIdRef = useRef(conversationId);
  const jumpToMessageIdRef = useRef(jumpToMessageId);

  conversationIdRef.current = conversationId;
  jumpToMessageIdRef.current = jumpToMessageId;

  const scrollToBottom = useCallback((behavior = 'smooth') => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  }, []);

  const checkIfNearBottom = useCallback(() => {
    if (!containerRef.current) return true;
    const { scrollTop, scrollHeight, clientHeight } = containerRef.current;
    return scrollHeight - scrollTop - clientHeight < SCROLL_THRESHOLD;
  }, []);

  const loadConversationData = useCallback(async () => {
    const cid = conversationId;
    const jid = jumpToMessageId;
    const account = currentUser?.id;
    const observedAt = Date.now();
    const scope = historyScope(account, cid);
    const load = { roomId: cid, accountId: account, changed: new Set() };
    explicitHistory.current = load;
    const stillCurrent = () => explicitHistory.current === load
      && conversationIdRef.current === cid && accountIdRef.current === account;
    setCachedHistory(null);
    if (!cid) {
      explicitHistory.current = null;
      setLoading(false);
      setConversation(null);
      setMessages([]);
      return;
    }
    setLoading(true);
    setError(null);

    try {
      let historyRes;
      const convRes = await getConversationRequest(cid);
      if (!stillCurrent()) return;

      if (jid) {
        historyRes = await getMessagesAroundRequest(cid, jid);
      } else {
        historyRes = await getMessageHistoryRequest(cid, { limit: PAGE_SIZE });
      }

      if (!stillCurrent()) return;
      setConversation(convRes.data.conversation);
      const rows = historyRes.data.messages || [];
      const changes = new Set(load.changed);
      setMessages((previous) => {
        if (!changes.size) return rows;
        if (!jid) return reconcileChatHistory(previous, rows, cid, changes);
        const byId = new Map(previous.filter((message) => message.conversationId === cid).map((message) => [message.id, message]));
        return rows.map((message) => changes.has(message.id) ? byId.get(message.id) ?? message : message);
      });
      if (historyCacheEnabled && !jid && !changes.size) {
        void savePrivateTextHistory({ ...scope, rows, observedAt }).catch(() => {});
      }
      setPagination(historyRes.data.pagination || { hasNextPage: false, nextCursor: null });
      markReadRequest(cid).catch(() => {});

      const socket = socketClientManager.connect();
      if (socket) {
        socket.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: cid });
        socket.emit(SOCKET_EVENTS.MESSAGE_READ, { conversationId: cid });
      }
    } catch (err) {
      if (!stillCurrent()) return;
      if (err.status === 401 || err.status === 403 || err.status === 404) {
        invalidateHistory(account, cid);
        setMessages([]);
        setConversation(null);
      } else if (historyCacheEnabled && account && (err.code === 'NETWORK_ERROR' || err.status >= 500)) {
        const rows = await readPrivateTextHistory(scope).catch(() => null);
        if (!stillCurrent()) return;
        if (rows?.length) {
          setCachedHistory({ roomId: cid, accountId: account, rows });
          setConversation(null);
          setMessages([]);
          return;
        }
      }
      setError(err.message || 'Failed to load conversation');
      addToast({ message: err.message || 'Failed to load conversation', type: 'error' });
    } finally {
      if (stillCurrent()) {
        explicitHistory.current = null;
        setLoading(false);
      }
    }
  }, [conversationId, jumpToMessageId, currentUser?.id, addToast]);

  useEffect(() => {
    void loadConversationData();
    return () => { explicitHistory.current = null; };
  }, [loadConversationData]);

  useEffect(() => {
    const reconnected = !previousOnline.current && online;
    previousOnline.current = online;
    if (historyCacheEnabled && reconnected && cachedHistory) void loadConversationData();
  }, [cachedHistory, loadConversationData, online]);

  useLayoutEffect(() => {
    if (loading || messages.length === 0) return;
    const viewport = containerRef.current;
    if (viewport && prevScrollHeightRef.current > 0) {
      viewport.scrollTop += viewport.scrollHeight - prevScrollHeightRef.current;
      prevScrollHeightRef.current = 0;
      return;
    }
    if (jumpToMessageIdRef.current) {
      const target = document.getElementById(`message-${jumpToMessageIdRef.current}`);
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'center' });
        jumpToMessageIdRef.current = null;
      }
      return;
    }
    if (isNearBottomRef.current) scrollToBottom('auto');
  }, [loading, messages.length, scrollToBottom]);

  useEffect(() => {
    if (!conversationId) return;
    const socket = socketClientManager.connect();
    if (!socket) return;

    const cid = conversationId;
    const account = accountIdRef.current;
    let closed = false;
    let needsRecovery = false;
    let generation = 0;
    let capture = null;
    const currentRoom = () => !closed && conversationIdRef.current === cid && accountIdRef.current === account;
    const remember = (id) => {
      capture?.add(id);
      rememberExplicitChange(cid, account, id);
    };
    const handleDisconnect = () => {
      generation++;
      needsRecovery = true;
    };
    const handleConnect = async () => {
      if (!currentRoom() || !needsRecovery) return;
      const run = ++generation;
      const stillValid = () => currentRoom() && generation === run && socket.connected;
      const changes = new Set();
      capture = changes;
      try {
        const ack = await socket.timeout(5000).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: cid });
        if (!stillValid() || !ack?.success) return;

        const observedAt = Date.now();
        const { data } = await getMessageHistoryRequest(cid, { limit: PAGE_SIZE });
        if (!stillValid()) return;
        const snapshot = data.messages || [];
        if (historyCacheEnabled && changes.size === 0) {
          void savePrivateTextHistory({ ...historyScope(account, cid), rows: snapshot, observedAt }).catch(() => {});
        }
        setMessages((previous) => reconcileChatHistory(previous, snapshot, cid, changes));
        setPagination(data.pagination || { hasNextPage: false, nextCursor: null });
        setLoadError(null);
        needsRecovery = false;
        const latestIncoming = snapshot.findLast((message) => message.senderId !== account && !message.isDeleted);
        if (latestIncoming) socket.emit(SOCKET_EVENTS.MESSAGE_DELIVERED, { conversationId: cid, messageId: latestIncoming.id });
      } catch {
        if (stillValid()) setLoadError('Could not sync recent messages. Reopen the chat to retry.');
      } finally {
        if (capture === changes) capture = null;
      }
    };

    const handleNewMessage = ({ message, conversationId: eventConvId }) => {
      if (eventConvId === cid) {
        remember(message.id);
        setMessages((prev) => prev.some((item) => item.id === message.id) ? prev : [...prev, message]);
        socket.emit(SOCKET_EVENTS.MESSAGE_DELIVERED, { conversationId: cid, messageId: message.id });
        socket.emit(SOCKET_EVENTS.MESSAGE_READ, { conversationId: cid });
        if (checkIfNearBottom()) {
          setTimeout(scrollToBottom, 50);
        }
      }
    };

    const handleDeletedMessage = ({ messageId, conversationId: eventConvId }) => {
      if (eventConvId === cid) {
        invalidateHistory(account, cid);
        setCachedHistory(null);
        remember(messageId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, isDeleted: true, content: '[This message was deleted]', attachments: [] }
              : m
          )
        );
      }
    };

    const handleMessageDelivered = ({ conversationId: eventConvId, messageId }) => {
      if (eventConvId === cid) {
        remember(messageId);
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId && m.status !== 'read' ? { ...m, status: 'delivered' } : m))
        );
      }
    };

    const handleMessageRead = ({ conversationId: eventConvId, messageId }) => {
      if (eventConvId === cid) {
        remember(messageId);
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, status: 'read' } : m))
        );
      }
    };

    const handleMessageEdited = ({ messageId, conversationId: eventConvId, content, isEdited, editedAt }) => {
      if (eventConvId === cid) {
        invalidateHistory(account, cid);
        setCachedHistory(null);
        remember(messageId);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, content, isEdited, editedAt } : m
          )
        );
      }
    };

    const handleMessagePinned = ({ messageId, conversationId: eventConvId }) => {
      if (eventConvId === cid) {
        remember(messageId);
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, isPinned: true } : m))
        );
      }
    };

    const handleMessageUnpinned = ({ messageId, conversationId: eventConvId }) => {
      if (eventConvId === cid) {
        remember(messageId);
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, isPinned: false } : m))
        );
      }
    };

    const handleReactionAdded = ({ messageId, conversationId: eventConvId, emoji, userId }) => {
      if (eventConvId === cid) {
        remember(messageId);
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== messageId) return m;
            const currentReactions = m.reactions || [];
            const existing = currentReactions.find((r) => {
              const rUserId = typeof r.userId === 'object' ? r.userId?.id : r.userId;
              return r.emoji === emoji && rUserId?.toString() === userId?.toString();
            });
            if (existing) return m;
            return { ...m, reactions: [...currentReactions, { emoji, userId }] };
          })
        );
      }
    };

    const handleReactionRemoved = ({ messageId, conversationId: eventConvId, emoji, userId }) => {
      if (eventConvId === cid) {
        remember(messageId);
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== messageId) return m;
            return {
              ...m,
              reactions: (m.reactions || []).filter((r) => {
                const rUserId = typeof r.userId === 'object' ? r.userId?.id : r.userId;
                return !(r.emoji === emoji && rUserId?.toString() === userId?.toString());
              }),
            };
          })
        );
      }
    };

    const handleReceiptUpdate = ({ conversationId: eventConvId, userId, status, lastReadAt, lastDeliveredAt }) => {
      if (eventConvId !== cid || !userId || (status !== 'read' && status !== 'delivered')) return;
      useSocketStore.getState().updateReceipt({ conversationId: eventConvId, userId, status, lastReadAt, lastDeliveredAt });
    };

    const handlePostingChanged = (event) => {
      if (event?.conversationId !== cid || typeof event.announcementOnly !== 'boolean') return;
      setConversation((old) => old?.id === cid ? { ...old, announcementOnly: event.announcementOnly } : old);
    };
    socket.on(SOCKET_EVENTS.CONVERSATION_POSTING_CHANGED, handlePostingChanged);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect', handleConnect);
    socket.on(SOCKET_EVENTS.MESSAGE_NEW, handleNewMessage);
    socket.on(SOCKET_EVENTS.MESSAGE_DELETED, handleDeletedMessage);
    socket.on(SOCKET_EVENTS.MESSAGE_DELIVERED, handleMessageDelivered);
    socket.on(SOCKET_EVENTS.MESSAGE_READ, handleMessageRead);
    socket.on(SOCKET_EVENTS.MESSAGE_EDITED, handleMessageEdited);
    socket.on(SOCKET_EVENTS.MESSAGE_PINNED, handleMessagePinned);
    socket.on(SOCKET_EVENTS.MESSAGE_UNPINNED, handleMessageUnpinned);
    socket.on(SOCKET_EVENTS.MESSAGE_REACTION_ADDED, handleReactionAdded);
    socket.on(SOCKET_EVENTS.MESSAGE_REACTION_REMOVED, handleReactionRemoved);
    socket.on(SOCKET_EVENTS.RECEIPT_UPDATE, handleReceiptUpdate);

    return () => {
      closed = true;
      socket.off(SOCKET_EVENTS.CONVERSATION_POSTING_CHANGED, handlePostingChanged);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect', handleConnect);
      socket.off(SOCKET_EVENTS.MESSAGE_NEW, handleNewMessage);
      socket.off(SOCKET_EVENTS.MESSAGE_DELETED, handleDeletedMessage);
      socket.off(SOCKET_EVENTS.MESSAGE_DELIVERED, handleMessageDelivered);
      socket.off(SOCKET_EVENTS.MESSAGE_READ, handleMessageRead);
      socket.off(SOCKET_EVENTS.MESSAGE_EDITED, handleMessageEdited);
      socket.off(SOCKET_EVENTS.MESSAGE_PINNED, handleMessagePinned);
      socket.off(SOCKET_EVENTS.MESSAGE_UNPINNED, handleMessageUnpinned);
      socket.off(SOCKET_EVENTS.MESSAGE_REACTION_ADDED, handleReactionAdded);
      socket.off(SOCKET_EVENTS.MESSAGE_REACTION_REMOVED, handleReactionRemoved);
      socket.off(SOCKET_EVENTS.RECEIPT_UPDATE, handleReceiptUpdate);
      socket.emit(SOCKET_EVENTS.LEAVE_CONVERSATION, { conversationId: cid });
    };
  }, [conversationId, checkIfNearBottom, scrollToBottom, rememberExplicitChange]);

  const handleLoadEarlier = useCallback(async () => {
    const cid = conversationIdRef.current;
    if (!pagination.nextCursor || loadingMore || !cid) return;
    setLoadingMore(true);
    setLoadError(null);

    try {
      const res = await getMessageHistoryRequest(cid, {
        cursor: pagination.nextCursor,
        cursorId: pagination.nextCursorId,
        limit: PAGE_SIZE,
      });
      if (conversationIdRef.current !== cid) return;
      const earlierMessages = res.data.messages || [];

      if (earlierMessages.length) {
        prevScrollHeightRef.current = containerRef.current?.scrollHeight || 0;
        setMessages((prev) => {
          const loadedIds = new Set(prev.map(({ id }) => id));
          return [...earlierMessages.filter(({ id }) => !loadedIds.has(id)), ...prev];
        });
      }
      setPagination(res.data.pagination || { hasNextPage: false, nextCursor: null });

    } catch (err) {
      setLoadError(err.message || 'Failed to load earlier messages');
      addToast({ message: err.message || 'Failed to load earlier messages', type: 'error' });
    } finally {
      setLoadingMore(false);
    }
  }, [pagination.nextCursor, pagination.nextCursorId, loadingMore, addToast]);

  useEffect(() => {
    const tasks = uploadTasks.current;
    setPendingAttachments([]);
    return () => {
      for (const task of tasks.values()) task.abort();
      tasks.clear();
    };
  }, [conversationId, currentUser?.id]);

  const removePendingAttachment = useCallback((clientId) => {
    uploadTasks.current.get(clientId)?.abort();
    const draftId = pendingAttachments.find((item) => item.clientId === clientId)?.attachment?.draftId;
    if (draftId) void discardPrivateDraftRequest(draftId).catch(() => {});
    setPendingAttachments((prev) => prev.filter((a) => a.clientId !== clientId));
  }, [pendingAttachments]);

  const uploadAttachment = useCallback(async (file) => {
    if (!online) {
      addToast({ message: 'Reconnect before attaching a file.', type: 'error' });
      return;
    }
    const room = conversationIdRef.current;
    if (!room) return;
    const clientId = `upload_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const controller = new AbortController();
    uploadTasks.current.set(clientId, controller);
    const newPending = {
      clientId,
      conversationId: room,
      file,
      progress: null,
      uploading: true,
      error: null,
      attachment: null,
    };

    setPendingAttachments((prev) => [...prev, newPending]);

    try {
      const data = await uploadMediaRequest(file, (progressEvent) => {
        const percentCompleted = uploadPercentage(progressEvent);
        setPendingAttachments((prev) =>
          prev.map((a) => (a.clientId === clientId ? { ...a, progress: percentCompleted } : a))
        );
      }, { conversationId: room, signal: controller.signal });

      if (controller.signal.aborted) return;
      setPendingAttachments((prev) =>
        prev.map((a) =>
          a.clientId === clientId
            ? { ...a, uploading: false, progress: 100, attachment: data.data.attachment }
            : a
        )
      );
    } catch (err) {
      if (controller.signal.aborted) return;
      setPendingAttachments((prev) =>
        prev.map((a) =>
          a.clientId === clientId
            ? { ...a, uploading: false, error: err.message || 'Upload failed' }
            : a
        )
      );
      addToast({ message: 'Attachment upload failed', type: 'error' });
    } finally {
      uploadTasks.current.delete(clientId);
    }
  }, [addToast, online]);

  const retryPendingAttachment = useCallback(async (clientId) => {
    const prior = pendingAttachments.find((item) => item.clientId === clientId);
    if (!online || !prior?.error || prior.conversationId !== conversationIdRef.current) return;
    removePendingAttachment(clientId);
    await uploadAttachment(prior.file);
  }, [online, pendingAttachments, removePendingAttachment, uploadAttachment]);

  const transmitMessage = useCallback(async ({ payload, accountId }, isRetry) => {
    if (activeSendRef.current || accountIdRef.current !== accountId || conversationIdRef.current !== payload.conversationId) return;
    const { content, conversationId: cid, idempotencyKey, replyTo, attachments } = payload;
    const tempId = `temp-${idempotencyKey}`;
    activeSendRef.current = tempId;
    setSending(true);
    const isCurrent = () => conversationIdRef.current === cid && accountIdRef.current === accountId;
    const optimistic = {
      id: tempId,
      content,
      senderId: accountId,
      sender: { id: accountId, username: currentUser?.username, displayName: currentUser?.displayName, avatarUrl: currentUser?.avatarUrl },
      conversationId: cid,
      status: 'sending',
      createdAt: new Date().toISOString(),
      idempotencyKey,
      replyTo,
      attachments,
      reactions: [],
      isEdited: false,
      isPinned: false,
      isDeleted: false,
    };
    setFailedMessages((prev) => prev.filter((item) => item.idempotencyKey !== idempotencyKey));
    setOptimisticMessages((prev) => [...prev, optimistic]);
    setMessages((prev) => [...prev, optimistic]);
    scrollToBottom('auto');

    try {
      const { data: { message } } = await sendMessageRequest(payload);
      if (!isCurrent()) return;
      if (content) setConfirmedDraftSend({ accountId, conversationId: cid, idempotencyKey, text: content });
      setMessages((prev) => {
        const canonical = prev.some((item) => item.id === message.id);
        const transient = prev.some((item) => item.id === tempId);
        if (canonical) return prev.filter((item) => item.id !== tempId);
        if (transient) return prev.map((item) => item.id === tempId ? message : item);
        return [...prev, message];
      });
      setTimeout(scrollToBottom, 50);
    } catch (err) {
      if (!isCurrent()) return;
      setMessages((prev) => prev.filter((item) => item.id !== tempId));
      setFailedMessages((prev) => [...prev, { accountId, payload, content, idempotencyKey, error: err.message || 'Failed to send' }]);
      addToast({ message: isRetry ? 'Message failed to send again.' : 'Message failed to send. Tap to retry.', type: 'error' });
    } finally {
      setOptimisticMessages((prev) => prev.filter((item) => item.id !== tempId));
      activeSendRef.current = null;
      setSending(false);
    }
  }, [currentUser, scrollToBottom, addToast]);

  const handleSendMessage = useCallback(async (e) => {
    e?.preventDefault();
    const cid = conversationId;
    if (!cid || !currentUser?.id || activeSendRef.current) return;

    const content = inputText.trim();
    const ready = pendingAttachments.filter((item) => item.conversationId === cid && !item.uploading && item.attachment && !item.error);
    if (!content && !ready.length) return;
    const idempotencyKey = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const payload = { conversationId: cid, content, idempotencyKey, replyTo: replyingTo?.id || null, attachments: ready.map((item) => item.attachment) };
    if (!online) {
      if (pendingAttachments.length || !content) {
        addToast({ message: 'Only text can be queued offline. Remove the attachment or reconnect.', type: 'error' });
        return;
      }
      if (sending || activeSendRef.current) return;
      activeSendRef.current = idempotencyKey;
      setSending(true);
      try {
        await queueOfflineText(payload);
        if (conversationIdRef.current === cid && accountIdRef.current === currentUser.id) {
          setInputText('');
          setReplyingTo(null);
        }
      } catch (error) {
        addToast({ message: error.message || 'Could not save the message offline.', type: 'error' });
      } finally {
        activeSendRef.current = null;
        setSending(false);
      }
      return;
    }
    const sentAttachmentIds = new Set(ready.map((item) => item.clientId));
    setPendingAttachments((prev) => prev.filter((item) => !sentAttachmentIds.has(item.clientId)));
    setInputText('');
    setReplyingTo(null);
    socketClientManager.getSocket()?.emit(SOCKET_EVENTS.TYPING_STOP, { conversationId: cid });
    await transmitMessage({ payload, accountId: currentUser.id }, false);
  }, [inputText, currentUser, replyingTo, pendingAttachments, conversationId, transmitMessage, online, sending, queueOfflineText, addToast]);

  const handleRetryMessage = useCallback((failed) => transmitMessage(failed, true), [transmitMessage]);

  const handleEditMessage = useCallback((messageId) => {
    const msg = messages.find((m) => m.id === messageId);
    if (msg) setEditingMessage(msg);
  }, [messages]);

  const handleCancelEdit = useCallback(() => {
    setEditingMessage(null);
  }, []);

  const submitEditMessage = useCallback(async (messageId, newContent) => {
    const account = accountIdRef.current;
    const cid = conversationIdRef.current;
    if (!cid) return;

    const previousContent = messages.find((m) => m.id === messageId)?.content;

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, content: newContent, isEdited: true } : m
      )
    );
    setEditingMessage(null);

    try {
      await editMessageRequest(messageId, { content: newContent });
      invalidateHistory(account, cid);
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, content: previousContent, isEdited: false } : m
        )
      );
      addToast({ message: err.message || 'Failed to edit message', type: 'error' });
    }
  }, [messages, addToast]);

  const handleDeleteMessage = useCallback(async (messageId) => {
    const account = accountIdRef.current;
    const cid = conversationIdRef.current;
    if (!cid) return;

    const previousMessage = messages.find((m) => m.id === messageId);

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, isDeleted: true, content: '[This message was deleted]', attachments: [] }
          : m
      )
    );

    try {
      await deleteMessageRequest(messageId);
      invalidateHistory(account, cid);
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? previousMessage : m))
      );
      addToast({ message: err.message || 'Failed to delete message', type: 'error' });
    }
  }, [messages, addToast]);

  const handleDeleteForEveryone = useCallback(async (messageId) => {
    const account = accountIdRef.current;
    const cid = conversationIdRef.current;
    if (!cid) return;

    const previousMessage = messages.find((m) => m.id === messageId);

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? { ...m, isDeleted: true, content: '[This message was deleted]', attachments: [] }
          : m
      )
    );

    try {
      await deleteMessageForEveryoneRequest(messageId);
      invalidateHistory(account, cid);
      addToast({ message: 'Message deleted for everyone', type: 'info' });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? previousMessage : m))
      );
      addToast({ message: err.message || 'Failed to delete message for everyone', type: 'error' });
    }
  }, [messages, addToast]);

  const handlePinMessage = useCallback(async (messageId) => {
    const cid = conversationIdRef.current;
    if (!cid) return;

    const previousMessage = messages.find((m) => m.id === messageId);

    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, isPinned: true } : m))
    );

    try {
      await pinMessageRequest(messageId);
      addToast({ message: 'Message pinned', type: 'info' });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? previousMessage : m))
      );
      addToast({ message: err.message || 'Failed to pin message', type: 'error' });
    }
  }, [messages, addToast]);

  const handleUnpinMessage = useCallback(async (messageId) => {
    const cid = conversationIdRef.current;
    if (!cid) return;

    const previousMessage = messages.find((m) => m.id === messageId);

    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, isPinned: false } : m))
    );

    try {
      await unpinMessageRequest(messageId);
      addToast({ message: 'Message unpinned', type: 'info' });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? previousMessage : m))
      );
      addToast({ message: err.message || 'Failed to unpin message', type: 'error' });
    }
  }, [messages, addToast]);

  const handleAddReaction = useCallback(async (messageId, emoji) => {
    const cid = conversationIdRef.current;
    if (!cid) return;

    const previousReactions = messages.find((m) => m.id === messageId)?.reactions || [];

    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        const currentReactions = m.reactions || [];
        const existing = currentReactions.find((r) => {
          const rUserId = typeof r.userId === 'object' ? r.userId?.id : r.userId;
          return r.emoji === emoji && rUserId?.toString() === currentUser?.id?.toString();
        });
        if (existing) {
          return {
            ...m,
            reactions: currentReactions.filter((r) => {
              const rUserId = typeof r.userId === 'object' ? r.userId?.id : r.userId;
              return !(r.emoji === emoji && rUserId?.toString() === currentUser?.id?.toString());
            }),
          };
        }
        return { ...m, reactions: [...currentReactions, { emoji, userId: currentUser?.id }] };
      })
    );

    try {
      await addReactionRequest(messageId, { emoji });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reactions: previousReactions } : m))
      );
      addToast({ message: err.message || 'Failed to add reaction', type: 'error' });
    }
  }, [messages, currentUser, addToast]);

  const handleRemoveReaction = useCallback(async (messageId, emoji) => {
    const cid = conversationIdRef.current;
    if (!cid) return;

    const previousReactions = messages.find((m) => m.id === messageId)?.reactions || [];

    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId) return m;
        return {
          ...m,
          reactions: (m.reactions || []).filter((r) => {
            const rUserId = typeof r.userId === 'object' ? r.userId?.id : r.userId;
            return !(r.emoji === emoji && rUserId?.toString() === currentUser?.id?.toString());
          }),
        };
      })
    );

    try {
      await removeReactionRequest(messageId, { emoji });
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reactions: previousReactions } : m))
      );
      addToast({ message: err.message || 'Failed to remove reaction', type: 'error' });
    }
  }, [messages, currentUser, addToast]);

  const handleForwardMessage = useCallback(async () => {
    setForwardingMessage(null);
    addToast({ message: 'Message forwarded', type: 'success' });
  }, [addToast]);


  const handleInputChange = useCallback((e) => {
    setInputText(e.target.value);
    const socket = socketClientManager.getSocket();
    const cid = conversationIdRef.current;

    if (socket && cid) {
      socket.emit(SOCKET_EVENTS.TYPING_START, { conversationId: cid });

      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        socket.emit(SOCKET_EVENTS.TYPING_STOP, { conversationId: cid });
      }, TYPING_TIMEOUT_MS);
    }
  }, []);

  const handleScroll = useCallback(() => {
    if (!containerRef.current) return;
    const { scrollTop } = containerRef.current;
    isNearBottomRef.current = scrollTop + containerRef.current.clientHeight >= (containerRef.current.scrollHeight - SCROLL_THRESHOLD);
  }, []);

  const handleRetryFailed = useCallback((idempotencyKey) => {
    const failed = failedMessages.find((m) => m.idempotencyKey === idempotencyKey);
    if (failed) {
      handleRetryMessage(failed);
    }
  }, [failedMessages, handleRetryMessage]);

  const formatDateSeparator = useCallback((timestamp) => {
    const date = new Date(timestamp);
    const now = new Date();
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);

    if (date.toDateString() === now.toDateString()) {
      return 'Today';
    }
    if (date.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    }
    return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
  }, []);

  const formatTime = useCallback((timestamp) => {
    return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, []);

  const getRecipient = useCallback(() => {
    if (!conversation) return { username: 'User', displayName: 'User', status: 'offline', lastSeen: null };
    const otherMember = conversation.members?.find((m) => {
      const mUserId = m.user?.id || (typeof m.userId === 'object' ? m.userId?.id : m.userId);
      return mUserId?.toString() !== currentUser?.id?.toString();
    });
    return (
      otherMember?.user ||
      (typeof otherMember?.userId === 'object' ? otherMember?.userId : null) ||
      { username: 'User', displayName: 'User', status: 'offline', lastSeen: null }
    );
  }, [conversation, currentUser]);

  const formatLastSeen = useCallback((lastSeen) => {
    if (!lastSeen) return 'Offline';
    const now = new Date();
    const lastSeenDate = new Date(lastSeen);
    const diffMs = now - lastSeenDate;
    const diffMins = Math.floor(diffMs / 60000);

    if (diffMins < 1) return 'Online';
    if (diffMins < 60) return `Last seen ${diffMins}m ago`;
    const diffHours = Math.floor(diffMins / 60);
    if (diffHours < 24) return `Last seen ${diffHours}h ago`;
    return `Last seen ${lastSeenDate.toLocaleDateString()}`;
  }, []);

  const getMessageReactions = useCallback((message) => {
    if (!message?.reactions || !Array.isArray(message.reactions)) return [];
    const reactionMap = {};
    message.reactions.forEach((r) => {
      if (!r || !r.emoji) return;
      if (!reactionMap[r.emoji]) {
        reactionMap[r.emoji] = { emoji: r.emoji, count: 0, userReacted: false };
      }
      reactionMap[r.emoji].count++;
      const rUserId = typeof r.userId === 'object' ? r.userId?.id : r.userId;
      if (rUserId && rUserId.toString() === currentUser?.id?.toString()) {
        reactionMap[r.emoji].userReacted = true;
      }
    });
    return Object.values(reactionMap);
  }, [currentUser]);

  return {
    conversation,
    messages: visibleMessages,
    loading,
    error,
    inputText,
    cachedHistory: cachedHistory && cachedHistory.accountId === currentUser?.id && cachedHistory?.roomId === conversationId ? cachedHistory.rows : null,
    reloadConversation: loadConversationData,
    confirmedDraftSend,
    sending,
    pagination,
    loadingMore,
    loadError,
    failedMessages: failedMessages.filter(({ payload, accountId }) => payload.conversationId === conversationId && accountId === currentUser?.id),
    optimisticMessages,
    typingUsers,
    currentUser,
    messagesEndRef,
    containerRef,
    scrollToBottom,
    checkIfNearBottom,
    handleLoadEarlier,
    handleSendMessage,
    handleRetryMessage,
    handleRetryFailed,
    handleEditMessage,
    handleDeleteMessage,
    handleDeleteForEveryone,
    handlePinMessage,
    handleUnpinMessage,
    handleAddReaction,
    handleRemoveReaction,
    handleInputChange,
    handleScroll,
    getRecipient,
    formatDateSeparator,
    formatTime,
    formatLastSeen,
    setInputText,
    replyingTo,
    setReplyingTo,
    editingMessage,
    handleCancelEdit,
    submitEditMessage,
    forwardingMessage,
    setForwardingMessage,
    onCancelForward: () => setForwardingMessage(null),
    onSubmitForward: handleForwardMessage,
    pendingAttachments,
    uploadAttachment,
    removePendingAttachment,
    retryPendingAttachment,
    getMessageReactions,
  };
}