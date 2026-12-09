import { useState, useEffect, useCallback, useRef } from 'react';
import { SOCKET_EVENTS } from '@virexo/shared';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Search, MessagesSquare, Settings, Sun, Moon, Monitor, ShieldAlert, LogOut, UsersRound, CircleAlert } from 'lucide-react';
import { usePreferencesStore } from '../store/usePreferencesStore';
import { useAuthStore } from '../store/useAuthStore';
import { useSocketStore } from '../store/useSocketStore';
import { useToast } from '../components/ui/Toast';
import { logoutRequest, logoutAllRequest, resendVerificationRequest } from '../api/authApi';
import { createDirectRequest, getConversationRequest, listConversationsRequest } from '../api/conversationApi';
import { Avatar } from '../components/ui/Avatar';
import { Dropdown } from '../components/ui/Dropdown';
import { NewDMModal } from '../components/NewDMModal';
import { CreateGroupModal } from '../components/CreateGroupModal';
import SearchModal from '../components/SearchModal';
import { ConversationList } from '../components/chat/ConversationList';
import { NotificationBell } from '../components/notifications/NotificationBell';
import { useGlobalSocket } from '../hooks/useGlobalSocket';
import { socketClientManager } from '../lib/socketClient';
import './chat-workspace.css';

export function AppLayout() {
  const { theme, setTheme } = usePreferencesStore();
  const { user, clearAuth } = useAuthStore();
  const connected = useSocketStore((state) => state.connected);
  const { addToast } = useToast();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const showList = pathname === '/' || pathname === '/conversations';

  useGlobalSocket();

  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cursor, setCursor] = useState(null);
  const [moreLoading, setMoreLoading] = useState(false);
  const [pageError, setPageError] = useState('');
  const currentRows = useRef([]);
  currentRows.current = conversations;
  const [sendingVerification, setSendingVerification] = useState(false);
  const [dmOpen, setDmOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const refresh = useCallback(async ({ background = false } = {}) => {
    if (!background) setLoading(true);
    setError('');
    try {
      const result = await listConversationsRequest({ limit: 50 });
      const incoming = result.data.conversations || [];
      setConversations((existing) => {
        const known = new Map(existing.map((item) => [item.id, item]));
        const newest = incoming.map((item) => {
          const old = known.get(item.id);
          if (!old?.lastMessage) return item;
          return !item.lastMessage || Date.parse(old.lastMessage.createdAt) > Date.parse(item.lastMessage.createdAt)
            ? { ...item, lastMessage: old.lastMessage } : item;
        });
        if (!background) return newest;
        const seen = new Set(newest.map((item) => item.id));
        return [...newest, ...existing.filter((item) => !seen.has(item.id))];
      });
      if (!background || !currentRows.current.length) setCursor(result.data.pagination?.nextCursor || null);
    } catch {
      if (!background) setError('Your chats couldn’t be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  useEffect(() => {
    const socket = socketClientManager.getSocket();
    if (!socket || !user?.id) return;
    let timer;
    let seenConnection = socket.connected;
    const refreshSoon = () => {
      if (!timer) timer = window.setTimeout(() => { timer = undefined; void refresh({ background: true }); }, 450);
    };
    const onConnect = () => { if (seenConnection) refreshSoon(); seenConnection = true; };
    const onMessage = ({ conversationId, message }) => {
      if (!conversationId || !message) return;
      if (!currentRows.current.some((item) => item.id === conversationId)) {
        refreshSoon();
        return;
      }
      setConversations((existing) => existing.map((item) => {
        if (item.id !== conversationId || (item.lastMessage && Date.parse(item.lastMessage.createdAt) > Date.parse(message.createdAt))) return item;
        return { ...item, lastMessage: message, updatedAt: message.createdAt || item.updatedAt };
      }));
    };
    const onMutation = () => refreshSoon();
    socket.on('connect', onConnect);
    socket.on(SOCKET_EVENTS.MESSAGE_NEW, onMessage);
    socket.on(SOCKET_EVENTS.MESSAGE_EDITED, onMutation);
    socket.on(SOCKET_EVENTS.MESSAGE_DELETED, onMutation);
    return () => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      socket.off(SOCKET_EVENTS.MESSAGE_NEW, onMessage);
      socket.off(SOCKET_EVENTS.MESSAGE_EDITED, onMutation);
      socket.off(SOCKET_EVENTS.MESSAGE_DELETED, onMutation);
    };
  }, [refresh, user?.id]);

  const loadMore = async () => {
    if (!cursor || moreLoading) return;
    setMoreLoading(true);
    setPageError('');
    try {
      const result = await listConversationsRequest({ limit: 50, cursor });
      const next = result.data.conversations || [];
      setConversations((existing) => {
        const seen = new Set(existing.map((item) => item.id));
        return [...existing, ...next.filter((item) => !seen.has(item.id))];
      });
      setCursor(result.data.pagination?.nextCursor || null);
    } catch {
      setPageError('Couldn’t load older chats.');
    } finally {
      setMoreLoading(false);
    }
  };

  useEffect(() => {
    const onKeyDown = (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const signOut = async (all = false) => {
    try {
      if (all) await logoutAllRequest();
      else await logoutRequest();
      clearAuth();
      navigate('/login', { replace: true });
    } catch {
      addToast({ type: 'error', message: 'Couldn’t sign out. Check your connection and try again.' });
    }
  };

  const resend = async () => {
    setSendingVerification(true);
    try {
      await resendVerificationRequest();
      addToast({ type: 'success', message: 'Verification email sent. Check your inbox.' });
    } catch {
      addToast({ type: 'error', message: 'Couldn’t resend the verification email.' });
    } finally {
      setSendingVerification(false);
    }
  };

  const onCreated = (conversation) => {
    setConversations((existing) => [conversation, ...existing.filter((item) => item.id !== conversation.id)]);

  };

  const openSearchResult = async (id, messageId) => {
    if (!id) return;
    try {
      const existing = conversations.find((item) => item.id === id);
      const conversation = existing || (await getConversationRequest(id)).data.conversation;
      const query = messageId ? `?jumpTo=${encodeURIComponent(messageId)}` : '';
      navigate(`/${conversation.type === 'direct' ? 'dms' : 'channels'}/${conversation.id}${query}`);
    } catch {
      addToast({ type: 'error', message: 'Couldn’t open this chat.' });
    }
  };

  const startSearchConversation = async (id, existing = false) => {
    if (existing) return openSearchResult(id);
    try {
      const result = await createDirectRequest({ recipientId: id });
      const conversation = result.data.conversation;
      onCreated(conversation);
      navigate(`/dms/${conversation.id}`);
    } catch {
      addToast({ type: 'error', message: 'Couldn’t start a chat with this person.' });
    }
  };

  const themeOptions = [
    { value: 'light', title: 'Light theme', Icon: Sun },
    { value: 'dark', title: 'Dark theme', Icon: Moon },
    { value: 'system', title: 'System theme', Icon: Monitor },
  ];
  const nextTheme = themeOptions[(themeOptions.findIndex((option) => option.value === theme) + 1) % themeOptions.length];

  return (
    <div className="vx-app" data-show-list={showList}>
      <header className="vx-top">
        <Link to="/" className="vx-logo">
          <span className="vx-logo-icon"><MessagesSquare size={20} aria-hidden="true" /></span>
          <span>virexo<span className="vx-logo-dot">.</span></span>
        </Link>
        <button type="button" className="vx-global-search" onClick={() => setSearchOpen(true)} aria-label="Search messages">
          <Search size={17} aria-hidden="true" /><span>Search messages</span><kbd>Ctrl K</kbd>
        </button>
        <div className="vx-account-actions">
          <span role="status" className="vx-connection" data-online={connected}><i />{connected ? 'Live' : 'Not connected'}</span>
          <button type="button" className="vx-icon vx-theme" onClick={() => setTheme(nextTheme.value)} aria-label={`Switch to ${nextTheme.title.toLowerCase()}`}>
            <nextTheme.Icon size={18} aria-hidden="true" />
          </button>
          <NotificationBell />
          <Dropdown
            trigger={<button type="button" className="vx-avatar-button" aria-label="Account menu"><Avatar name={user?.displayName || user?.username || 'Account'} src={user?.avatarUrl} size="sm" /></button>}
            items={[
              { label: 'Settings', icon: <Settings size={16} />, onClick: () => navigate('/settings') },
              { label: `Switch to ${nextTheme.title.toLowerCase()}`, icon: <nextTheme.Icon size={16} />, onClick: () => setTheme(nextTheme.value) },
              ...(user?.role === 'admin' ? [{ label: 'Admin dashboard', icon: <ShieldAlert size={16} />, onClick: () => navigate('/admin') }] : []),
              { divider: true },
              { label: 'Sign out all devices', onClick: () => signOut(true) },
              { label: 'Sign out', icon: <LogOut size={16} />, danger: true, onClick: () => signOut() },
            ]}
          />
        </div>
      </header>
      {user?.isEmailVerified === false && (
        <div className="vx-verify"><CircleAlert size={15} aria-hidden="true" /><span>Verify your email address.</span><button type="button" onClick={resend} disabled={sendingVerification}>{sendingVerification ? 'Sending…' : 'Resend email'}</button></div>
      )}
      <div className="vx-workspace">
        <ConversationList conversations={conversations} currentUserId={user?.id} loading={loading} error={error} onRetry={() => refresh()} moreLoading={moreLoading} pageError={pageError} hasMore={!!cursor} onLoadMore={loadMore} onNewChat={() => setDmOpen(true)} onNewGroup={() => setGroupOpen(true)} />
        <main className="vx-main">
          {showList ? (
            <div className="vx-welcome">
              <div className="vx-welcome-mark"><MessagesSquare size={36} aria-hidden="true" /></div>
              <h1>Your conversations</h1>
              <p>Open a chat to pick up where you left off, or start something new.</p>
              <button type="button" className="vx-primary" onClick={() => setDmOpen(true)}>New message</button>
              <button type="button" className="vx-secondary" onClick={() => setGroupOpen(true)}><UsersRound size={17} aria-hidden="true" /> Create a group</button>
            </div>
          ) : (
            <>
              {!/^\/(dms|channels)\//.test(pathname) && <Link className="vx-mobile-home" to="/">← Chats</Link>}
              <Outlet />
            </>
          )}
        </main>
      </div>
      <SearchModal isOpen={searchOpen} onClose={() => setSearchOpen(false)} onJumpToMessage={openSearchResult} onStartConversation={startSearchConversation} />
      <NewDMModal isOpen={dmOpen} onClose={() => setDmOpen(false)} onConversationGroupCreated={onCreated} />
      <CreateGroupModal isOpen={groupOpen} onClose={() => setGroupOpen(false)} onGroupCreated={onCreated} />
    </div>
  );
}
