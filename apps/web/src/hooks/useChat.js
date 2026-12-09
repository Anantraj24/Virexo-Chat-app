import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useAuthStore } from '../store/useAuthStore';
import { useToast } from '../components/ui/Toast';
import { useSocketStore } from '../store/useSocketStore';
import { socketClientManager } from '../lib/socketClient';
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
import { uploadMediaRequest } from '../api/mediaApi';
import { getConversationRequest } from '../api/conversationApi';
import { applyReceipt, mergeTimeline } from '../lib/chatTimeline';

const PAGE_SIZE = 50;
const TYPING_TIMEOUT_MS = 2000;
const SCROLL_THRESHOLD = 100;

export function useChat(conversationId, jumpToMessageId = null) {
  const { user: currentUser } = useAuthStore();
  const currentUserId = currentUser?.id;
  const { addToast } = useToast();
  const typingIndicatorsMap = useSocketStore((state) => state.typingIndicators[conversationId]);
  const typingUsers = useMemo(() => {
    if (!typingIndicatorsMap) return [];
    return Object.values(typingIndicatorsMap);
  }, [typingIndicatorsMap]);

  const [conversation, setConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [inputText, setInputText] = useState('');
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

  const messagesEndRef = useRef(null);
  const containerRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const prevScrollHeightRef = useRef(0);
  const conversationIdRef = useRef(conversationId);
  const jumpToMessageIdRef = useRef(jumpToMessageId);
  const requestRevision = useRef(0);
  const pendingSend = useRef(new Set());
  const renderedJump = useRef(null);
  const queuedFiles = useRef(new Set());
  const messagesRef = useRef([]);
  const lastReadRequest = useRef(null);
  messagesRef.current = messages;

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

  const loadConversationData = useCallback(async ({ background = false } = {}) => {
    const cid = conversationId;
    if (!cid) { setLoading(false); return; }
    const revision = ++requestRevision.current;
    const current = () => conversationIdRef.current === cid && requestRevision.current === revision;
    if (!background) { setLoading(true); setError(null); }
    try {
      const [convRes, historyRes] = await Promise.all([
        getConversationRequest(cid),
        jumpToMessageId && !background
          ? getMessagesAroundRequest(cid, jumpToMessageId)
          : getMessageHistoryRequest(cid, { limit: PAGE_SIZE }),
      ]);
      if (!current()) return;
      const history = historyRes.data.messages || [];
      const latest = history.at(-1);
      const next = historyRes.data.pagination || { hasNextPage: Boolean(historyRes.data.nextCursor), nextCursor: historyRes.data.nextCursor || null };
      const previous = messagesRef.current.filter((m) => m.conversationId === cid && !m.id.startsWith('temp-'));
      const reconnectGap = background && history.length > 0 && previous.length > 0 && !history.some((msg) => previous.some((old) => old.id === msg.id));
      setError(null);
      setConversation(convRes.data.conversation);
      setMessages((prev) => {
        const sameChat = prev.filter((m) => m.conversationId === cid);
        const preserved = reconnectGap
          ? sameChat.filter((m) => m.id.startsWith('temp-') || new Date(m.createdAt) > new Date(latest.createdAt))
          : sameChat;
        return mergeTimeline(preserved, history);
      });
      if (!background || reconnectGap || previous.length === 0) setPagination(next);
      if (latest && !jumpToMessageId && document.visibilityState === 'visible') {
        markReadRequest(cid, latest.id).catch(() => {});
      }
      if (!background || checkIfNearBottom()) requestAnimationFrame(() => scrollToBottom('auto'));
    } catch (err) {
      if (!current()) return;
      if (!background || err.status === 403 || err.status === 404) {
        setError(err.message || 'Failed to load conversation');
        if (background) { setConversation(null); setMessages([]); }
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [conversationId, jumpToMessageId, checkIfNearBottom, scrollToBottom]);

  useEffect(() => {
    ++requestRevision.current;
    renderedJump.current = null;
    lastReadRequest.current = null;
    setConversation(null);
    setMessages([]);
    setPagination({ hasNextPage: false, nextCursor: null });
    setInputText('');
    setReplyingTo(null);
    setEditingMessage(null);
    setPendingAttachments([]);
    queuedFiles.current.clear();
    setOptimisticMessages([]);
    setFailedMessages([]);
    setSending(false);
    loadConversationData();
    return () => {
      ++requestRevision.current;
      clearTimeout(typingTimeoutRef.current);
    };
  }, [loadConversationData]);

  useEffect(() => {
    if (loading || !jumpToMessageId || renderedJump.current === jumpToMessageId) return;
    const el = document.getElementById(`message-${jumpToMessageId}`);
    if (el) {
      renderedJump.current = jumpToMessageId;
      el.scrollIntoView({ behavior: 'auto', block: 'center' });
    }
  }, [loading, messages, jumpToMessageId]);

  useEffect(() => {
    const socket = socketClientManager.connect();
    if (!socket || !conversationId) return;

    const cid = conversationId;
    const readVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const last = messagesRef.current.filter((m) => m.conversationId === cid && !m.id.startsWith('temp-')).at(-1);
      if (last && checkIfNearBottom()) markReadRequest(cid, last.id).catch(() => {});
    };
    let connectedOnce = socket.connected;
    const join = () => {
      socket.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: cid });
      if (connectedOnce) void loadConversationData({ background: true });
      connectedOnce = true;
    };
    if (socket.connected) socket.emit(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: cid });
    document.addEventListener('visibilitychange', readVisible);
    socket.on('connect', join);

    const handleNewMessage = ({ message, conversationId: eventConvId }) => {
      if (eventConvId === cid) {
        const atBottom = checkIfNearBottom();
        setMessages((prev) => mergeTimeline(prev, [message]));
        if (message.senderId !== currentUserId && socket.connected) {
          const event = atBottom && document.visibilityState === 'visible'
            ? SOCKET_EVENTS.MESSAGE_READ : SOCKET_EVENTS.MESSAGE_DELIVERED;
          socket.emit(event, { conversationId: cid, messageId: message.id });
        }
        if (atBottom && !jumpToMessageIdRef.current) setTimeout(scrollToBottom, 50);
      }
    };

    const handleDeletedMessage = ({ messageId, conversationId: eventConvId }) => {
      if (eventConvId === cid) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId
              ? { ...m, isDeleted: true, content: '[This message was deleted]', attachments: [] }
              : m
          )
        );
      }
    };

    const handleMessageEdited = ({ messageId, conversationId: eventConvId, content, isEdited, editedAt }) => {
      if (eventConvId === cid) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === messageId ? { ...m, content, isEdited, editedAt } : m
          )
        );
      }
    };

    const handleMessagePinned = ({ messageId, conversationId: eventConvId }) => {
      if (eventConvId === cid) {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, isPinned: true } : m))
        );
      }
    };

    const handleMessageUnpinned = ({ messageId, conversationId: eventConvId }) => {
      if (eventConvId === cid) {
        setMessages((prev) =>
          prev.map((m) => (m.id === messageId ? { ...m, isPinned: false } : m))
        );
      }
    };

    const handleReactionAdded = ({ messageId, conversationId: eventConvId, emoji, userId }) => {
      if (eventConvId === cid) {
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

    const handleReceiptUpdate = (event) => {
      if (event.conversationId === cid) setMessages((prev) => applyReceipt(prev, event, currentUserId));
    };

    socket.on(SOCKET_EVENTS.MESSAGE_NEW, handleNewMessage);
    socket.on(SOCKET_EVENTS.MESSAGE_DELETED, handleDeletedMessage);
    socket.on(SOCKET_EVENTS.MESSAGE_EDITED, handleMessageEdited);
    socket.on(SOCKET_EVENTS.MESSAGE_PINNED, handleMessagePinned);
    socket.on(SOCKET_EVENTS.MESSAGE_UNPINNED, handleMessageUnpinned);
    socket.on(SOCKET_EVENTS.MESSAGE_REACTION_ADDED, handleReactionAdded);
    socket.on(SOCKET_EVENTS.MESSAGE_REACTION_REMOVED, handleReactionRemoved);
    socket.on(SOCKET_EVENTS.RECEIPT_UPDATE, handleReceiptUpdate);

    return () => {
      document.removeEventListener('visibilitychange', readVisible);
      socket.off('connect', join);
      socket.off(SOCKET_EVENTS.MESSAGE_NEW, handleNewMessage);
      socket.off(SOCKET_EVENTS.MESSAGE_DELETED, handleDeletedMessage);
          socket.off(SOCKET_EVENTS.MESSAGE_EDITED, handleMessageEdited);
      socket.off(SOCKET_EVENTS.MESSAGE_PINNED, handleMessagePinned);
      socket.off(SOCKET_EVENTS.MESSAGE_UNPINNED, handleMessageUnpinned);
      socket.off(SOCKET_EVENTS.MESSAGE_REACTION_ADDED, handleReactionAdded);
      socket.off(SOCKET_EVENTS.MESSAGE_REACTION_REMOVED, handleReactionRemoved);
      socket.off(SOCKET_EVENTS.RECEIPT_UPDATE, handleReceiptUpdate);
      if (socket.connected) socket.emit(SOCKET_EVENTS.LEAVE_CONVERSATION, { conversationId: cid });
    };
  }, [conversationId, currentUserId, checkIfNearBottom, scrollToBottom, loadConversationData]);

  const handleLoadEarlier = useCallback(async () => {
    const cid = conversationIdRef.current;
    if (!pagination.nextCursor || loadingMore || !cid) return;
    setLoadingMore(true);
    setLoadError(null);

    const wasNearBottom = checkIfNearBottom();
    prevScrollHeightRef.current = containerRef.current?.scrollHeight || 0;

    try {
      const res = await getMessageHistoryRequest(cid, {
        cursor: pagination.nextCursor,
        limit: PAGE_SIZE,
      });
      const earlierMessages = res.data.messages || [];

      if (conversationIdRef.current !== cid) return;
      setMessages((prev) => mergeTimeline(prev, earlierMessages));
      setPagination(res.data.pagination || { hasNextPage: false, nextCursor: null });

      if (wasNearBottom) {
        requestAnimationFrame(() => scrollToBottom('auto'));
      } else if (containerRef.current && prevScrollHeightRef.current > 0) {
        const container = containerRef.current;
        const before = prevScrollHeightRef.current;
        requestAnimationFrame(() => {
          if (conversationIdRef.current === cid && containerRef.current === container) {
            container.scrollTop += container.scrollHeight - before;
          }
        });
      }
    } catch (err) {
      setLoadError(err.message || 'Failed to load earlier messages');
      addToast({ message: err.message || 'Failed to load earlier messages', type: 'error' });
    } finally {
      setLoadingMore(false);
    }
  }, [pagination.nextCursor, loadingMore, checkIfNearBottom, scrollToBottom, addToast]);

  const removePendingAttachment = useCallback((clientId) => {
    queuedFiles.current.delete(clientId);
    setPendingAttachments((prev) => prev.filter((a) => a.clientId !== clientId));
  }, []);

  const uploadAttachment = useCallback(async (file) => {
    const cid = conversationIdRef.current;
    if (!cid) return;
    if (file.size > 10 * 1024 * 1024) {
      addToast({ message: 'Files must be 10 MB or smaller', type: 'error' });
      return;
    }
    if (queuedFiles.current.size >= 4) {
      addToast({ message: 'Use up to four files per message', type: 'error' });
      return;
    }
    const clientId = `upload_${globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)}`;
    queuedFiles.current.add(clientId);
    const newPending = {
      clientId,
      file,
      progress: 0,
      uploading: true,
      error: null,
      attachment: null,
    };

    setPendingAttachments((prev) => [...prev, newPending]);

    try {
      const data = await uploadMediaRequest(file, cid, (progressEvent) => {
        const percentCompleted = progressEvent.total ? Math.round((progressEvent.loaded * 100) / progressEvent.total) : 0;
        setPendingAttachments((prev) =>
          prev.map((a) => (a.clientId === clientId ? { ...a, progress: percentCompleted } : a))
        );
      });

      setPendingAttachments((prev) =>
        prev.map((a) =>
          a.clientId === clientId
            ? { ...a, uploading: false, progress: 100, attachment: data.data.attachment }
            : a
        )
      );
    } catch (err) {
      setPendingAttachments((prev) =>
        prev.map((a) =>
          a.clientId === clientId
            ? { ...a, uploading: false, error: err.message || 'Upload failed' }
            : a
        )
      );
      addToast({ message: 'Attachment upload failed', type: 'error' });
    }
  }, [addToast]);

  const handleSendMessage = useCallback(async (e) => {
    e?.preventDefault();
    
    const content = inputText.trim();
    const readyAttachments = pendingAttachments
      .filter((a) => !a.uploading && a.attachment && !a.error)
      .map((a) => a.attachment);

    if (!content && readyAttachments.length === 0) return;
    if (sending || pendingAttachments.some((a) => a.uploading || a.error)) return;

    const cid = conversationId;
    if (!cid || pendingSend.current.has(cid)) return;
    pendingSend.current.add(cid);
    const idempotencyKey =
      typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString();
    const tempId = `temp-${idempotencyKey}`;

    setInputText('');
    setSending(true);
    setReplyingTo(null);

    const socket = socketClientManager.getSocket();
    if (socket?.connected) {
      socket.emit(SOCKET_EVENTS.TYPING_STOP, { conversationId: cid });
    }

    const optimisticMsg = {
      id: tempId,
      content,
      senderId: currentUser?.id,
      sender: { id: currentUser?.id, username: currentUser?.username, displayName: currentUser?.displayName, avatarUrl: currentUser?.avatarUrl },
      conversationId: cid,
      status: 'sending',
      createdAt: new Date().toISOString(),
      isDeleted: false,
      idempotencyKey,
      replyTo: replyingTo?.id || null,
      reactions: [],
      isEdited: false,
      isPinned: false,
      attachments: readyAttachments,
    };

    setOptimisticMessages((prev) => [...prev, optimisticMsg]);
    setMessages((prev) => [...prev, optimisticMsg]);
    scrollToBottom('auto');

    try {
      const res = await sendMessageRequest({
        conversationId: cid,
        content,
        idempotencyKey,
        replyTo: replyingTo?.id || null,
        attachments: readyAttachments,
      });

      if (conversationIdRef.current !== cid) return;
      const uploaded = new Set(readyAttachments.map((a) => a.ticket));
      pendingAttachments.filter((a) => uploaded.has(a.attachment?.ticket)).forEach((a) => queuedFiles.current.delete(a.clientId));
      setPendingAttachments((prev) => prev.filter((a) => !uploaded.has(a.attachment?.ticket)));

      const newMsg = res.data.message;
      setMessages((prev) => mergeTimeline(prev, [newMsg]));
      setOptimisticMessages((prev) => prev.filter((m) => m.id !== tempId));
      setTimeout(scrollToBottom, 50);
    } catch (err) {
      if (conversationIdRef.current !== cid) return;
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setOptimisticMessages((prev) => prev.filter((m) => m.id !== tempId));
      const uploaded = new Set(readyAttachments.map((a) => a.ticket));
      pendingAttachments.filter((a) => uploaded.has(a.attachment?.ticket)).forEach((a) => queuedFiles.current.delete(a.clientId));
      setPendingAttachments((prev) => prev.filter((a) => !uploaded.has(a.attachment?.ticket)));
      setFailedMessages((prev) => [...prev, { content, idempotencyKey, attachments: readyAttachments, replyTo: replyingTo?.id || null, error: err.message || 'Failed to send' }]);
      addToast({ message: 'Message failed to send. Tap to retry.', type: 'error' });
    } finally {
      pendingSend.current.delete(cid);
      if (conversationIdRef.current === cid) setSending(false);
    }
  }, [inputText, sending, currentUser, scrollToBottom, addToast, replyingTo, pendingAttachments, conversationId]);

  const handleRetryMessage = useCallback(async (failedMsg) => {
    const cid = conversationIdRef.current;
    if (!cid || pendingSend.current.has(cid)) return;
    pendingSend.current.add(cid);

    setFailedMessages((prev) => prev.filter((m) => m.idempotencyKey !== failedMsg.idempotencyKey));
    setSending(true);

    const tempId = `temp-${failedMsg.idempotencyKey}`;
    const optimisticMsg = {
      id: tempId,
      content: failedMsg.content,
      senderId: currentUser?.id,
      sender: { id: currentUser?.id, username: currentUser?.username, displayName: currentUser?.displayName, avatarUrl: currentUser?.avatarUrl },
      conversationId: cid,
      status: 'sending',
      createdAt: new Date().toISOString(),
      isDeleted: false,
      idempotencyKey: failedMsg.idempotencyKey,
      replyTo: failedMsg.replyTo,
      attachments: failedMsg.attachments || [],
      reactions: [],
      isEdited: false,
      isPinned: false,
    };

    setMessages((prev) => [...prev, optimisticMsg]);
    scrollToBottom('auto');

    try {
      const res = await sendMessageRequest({
        conversationId: cid,
        content: failedMsg.content,
        idempotencyKey: failedMsg.idempotencyKey,
        replyTo: failedMsg.replyTo,
      attachments: failedMsg.attachments || [],
      });

      const newMsg = res.data.message;
      if (conversationIdRef.current !== cid) return;
      setMessages((prev) => mergeTimeline(prev, [newMsg]));
      setOptimisticMessages((prev) => prev.filter((m) => m.id !== tempId));
      setTimeout(scrollToBottom, 50);
    } catch (err) {
      if (conversationIdRef.current !== cid) return;
      setMessages((prev) => prev.filter((m) => m.id !== tempId));
      setOptimisticMessages((prev) => prev.filter((m) => m.id !== tempId));
      setFailedMessages((prev) => [...prev, { ...failedMsg, error: err.message || 'Failed to send' }]);
      addToast({ message: 'Message failed to send again.', type: 'error' });
    } finally {
      pendingSend.current.delete(cid);
      if (conversationIdRef.current === cid) setSending(false);
    }
  }, [currentUser, scrollToBottom, addToast]);

  const handleEditMessage = useCallback((messageId) => {
    const msg = messages.find((m) => m.id === messageId);
    if (msg) setEditingMessage(msg);
  }, [messages]);

  const handleCancelEdit = useCallback(() => {
    setEditingMessage(null);
  }, []);

  const submitEditMessage = useCallback(async (messageId, newContent) => {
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
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? previousMessage : m))
      );
      addToast({ message: err.message || 'Failed to delete message', type: 'error' });
    }
  }, [messages, addToast]);

  const handleDeleteForEveryone = useCallback(async (messageId) => {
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



  const handleInputChange = useCallback((e) => {
    setInputText(e.target.value);
    const socket = socketClientManager.getSocket();
    const cid = conversationIdRef.current;

    if (socket?.connected && cid) {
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
    if (isNearBottomRef.current && document.visibilityState === 'visible') {
      const cid = conversationIdRef.current;
      const latest = messagesRef.current.filter((m) => m.conversationId === cid && !m.id.startsWith('temp-')).at(-1);
      if (latest && lastReadRequest.current !== latest.id) {
        lastReadRequest.current = latest.id;
        markReadRequest(cid, latest.id).catch(() => {
          if (lastReadRequest.current === latest.id) lastReadRequest.current = null;
        });
      }
    }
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
    messages,
    loading,
    error,
    inputText,
    sending,
    pagination,
    loadingMore,
    loadError,
    failedMessages,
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
    retryCurrent: loadConversationData,
    pendingAttachments,
    uploadAttachment,
    removePendingAttachment,
    getMessageReactions,
  };
}