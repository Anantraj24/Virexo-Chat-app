import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { parseConversationId, SOCKET_EVENTS } from '@virexo/shared';
import { socketClientManager } from '../lib/socketClient';
import { revokePrivateTextHistory } from '../lib/privateHistoryCache';
import { Link, matchPath, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, MessageSquare, Moon, Search, Settings, Sun } from 'lucide-react';
import { usePreferencesStore } from '../store/usePreferencesStore';
import { useAuthStore } from '../store/useAuthStore';
import { useSocketStore } from '../store/useSocketStore';
import { useToast } from '../components/ui/Toast';
import { resendVerificationRequest } from '../api/authApi';
import { listConversationsRequest } from '../api/conversationApi';
import { Avatar } from '../components/ui/Avatar';
import { NewDMModal } from '../components/NewDMModal';
import { CreateGroupModal } from '../components/CreateGroupModal';
import { JoinGroupInviteModal } from '../components/JoinGroupInviteModal';
import { CommunityDirectoryModal } from '../components/CommunityDirectoryModal';
import { GroupSettingsModal } from '../components/GroupSettingsModal';
import { ConversationList } from '../components/chat/ConversationList';
import { NotificationBell } from '../components/notifications/NotificationBell';
import { CallPanel } from '../components/calls/CallPanel.jsx';
import { CallHistoryDialog } from '../components/calls/CallHistoryDialog.jsx';
import { useDirectCalls } from '../hooks/useDirectCalls.js';
import { useGlobalSocket } from '../hooks/useGlobalSocket';
import { useBackgroundTextOutbox } from '../hooks/useBackgroundTextOutbox';

const SearchModal = lazy(() => import('../components/SearchModal'));

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

export function AppLayout() {
  const { theme, setTheme } = usePreferencesStore();
  const user = useAuthStore((state) => state.user);
  const connected = useSocketStore((state) => state.connected);
  const { addToast } = useToast();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const online = useOnline();
  const inbox = pathname === '/' || pathname === '/conversations';
  const activeRoom = (matchPath('/dms/:id', pathname) || matchPath('/channels/:id', pathname))?.params.id;

  useGlobalSocket();
  const calls = useDirectCalls(user?.id);

  const [resending, setResending] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [modal, setModal] = useState(null);
  const [historyAccount, setHistoryAccount] = useState(null);
  const [searchUsed, setSearchUsed] = useState(false);
  useEffect(() => {
    if (!online || historyAccount !== user?.id || modal) setHistoryAccount(null);
  }, [online, user?.id, historyAccount, modal]);
  const openSearch = useCallback(() => {
    setSearchUsed(true);
    setModal('search');
  }, []);
  const [groupSettings, setGroupSettings] = useState(null);
  const conversationLoad = useRef(0);

  const load = useCallback(async () => {
    const request = ++conversationLoad.current;
    setLoading(true);
    setError(false);
    try {
      const result = await listConversationsRequest({ limit: 50 });
      if (request === conversationLoad.current) setConversations(result.data.conversations ?? []);
    } catch {
      if (request === conversationLoad.current) setError(true);
    } finally {
      if (request === conversationLoad.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    const socket = socketClientManager.connect();
    if (!socket) return;
    function onRevoked(event) {
      const roomId = parseConversationId(event);
      if (!roomId) return;
      setConversations((rows) => rows.filter(({ id }) => id !== roomId));
      setGroupSettings((previous) => previous?.id === roomId ? null : previous);
      if (import.meta.env.VITE_PRIVATE_TEXT_HISTORY === 'true') {
        void revokePrivateTextHistory({ accountId: user.id, roomId }).catch(() => {});
      }
      if (roomId === activeRoom) navigate('/', { replace: true });
      void load();
    }
    socket.on(SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED, onRevoked);
    return () => socket.off(SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED, onRevoked);
  }, [user?.id, activeRoom, load, navigate]);

  useBackgroundTextOutbox({ accountId: user?.id, activeRoom, online, onFlushed: load });

  useEffect(() => {
    if (online) void load();
    else setLoading(false);
  }, [load, online]);

  useEffect(() => {
    const keydown = (event) => {
      if (event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        openSearch();
      }
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [openSearch]);

  function upsert(conversation) {
    setConversations((old) => [conversation, ...old.filter((item) => item.id !== conversation.id)]);
  }

  function openConversation(conversation) {
    upsert(conversation);
    setModal(null);
    navigate('/' + (conversation.type === 'direct' ? 'dms' : 'channels') + '/' + conversation.id);
  }

  async function resend() {
    setResending(true);
    try {
      await resendVerificationRequest();
      addToast({ message: 'Verification requested. Check your email.', type: 'info' });
    } catch {
      addToast({ message: 'Could not request verification. Try again.', type: 'error' });
    } finally {
      setResending(false);
    }
  }

  return (
    <div className={`vx-shell ${inbox ? 'vx-inbox-active' : 'vx-thread-active'}`}>
      <header className="vx-top">
        <Link to="/" className="vx-brand"><MessageSquare aria-hidden="true" size={19} /> Virexo</Link>
        <div className="vx-tools">
          <button type="button" className="vx-tool" onClick={openSearch} aria-label="Search Virexo"><Search size={18} /></button>
          <NotificationBell />
          <button type="button" className="vx-tool" aria-label={theme === 'light' ? 'Dark theme' : 'Light theme'} onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>{theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}</button>
          <Link className="vx-tool" to="/settings" aria-label="Settings"><Settings size={18} /></Link>
          <Link className="vx-tool vx-profile" to="/settings" aria-label="Your account"><Avatar name={user?.displayName || user?.username || 'You'} src={user?.avatarUrl} size="sm" /></Link>
        </div>
      </header>
      {user?.isEmailVerified === false && <div className="vx-banner"><AlertTriangle size={15} aria-hidden="true" /><span>Verify your email address.</span><button type="button" disabled={resending || !online} onClick={resend}>{resending ? 'Requesting…' : 'Resend'}</button></div>}
      {!online || !connected ? <div className="vx-connection" role="status">{online ? 'Connecting to chat…' : 'You’re offline. Text sent in this open chat will queue on this device.'}</div> : null}
      <div className="vx-workspace">
        <aside className="vx-inbox" aria-label="Inbox">
          {import.meta.env.VITE_COMMUNITIES_ENABLED === 'true' && (
            <button type="button" disabled={!online} className="mx-4 min-h-11 text-sm underline"
              onClick={() => setModal('communities')}>Communities</button>
          )}
          {import.meta.env.VITE_GROUP_INVITES_ENABLED === 'true' && (
            <button type="button" disabled={!online} className="mx-4 min-h-11 text-sm underline"
              onClick={() => setModal('invite')}>Join with an invite</button>
          )}
          {calls && <button type="button" disabled={!online} className="mx-4 min-h-11 text-sm underline"
            onClick={() => { setModal(null); setHistoryAccount(user.id); }}>Call history</button>}
          <ConversationList conversations={conversations} currentUserId={user?.id} loading={loading} error={error} onRetry={load} onNewChat={() => setModal('dm')} onNewGroup={() => setModal('group')} />
        </aside>
        <main className="vx-main">
          {inbox ? <div className="vx-start"><div className="vx-start-icon"><MessageSquare size={26} aria-hidden="true" /></div><h1>Open a conversation</h1><p>Pick a chat or start a new one.</p><button type="button" onClick={() => setModal('dm')}>New chat</button></div> : (
            <>
              <Link className="vx-mobile-back" to="/"><ArrowLeft size={18} aria-hidden="true" /> Chats</Link>
              <Outlet context={{ showGroupSettings: setGroupSettings, online, startCall: calls?.start, callBusy: Boolean(calls?.busy || calls?.view) }} />
            </>
          )}
        </main>
      </div>
      {calls && <CallPanel controller={calls} />}
      {calls && online && historyAccount && historyAccount === user?.id && <CallHistoryDialog key={historyAccount}
        onClose={() => setHistoryAccount(null)} />}
      {searchUsed && (
        <Suspense fallback={modal === 'search' ? <div role="status" className="fixed bottom-5 right-5 z-40 rounded-lg border bg-zinc-950 p-3 text-white">Opening search…</div> : null}>
          <SearchModal isOpen={modal === 'search'} onClose={() => setModal(null)} conversations={conversations} currentUserId={user?.id} />
        </Suspense>
      )}
      <NewDMModal isOpen={modal === 'dm'} onClose={() => setModal(null)} onCreated={openConversation} />
      <CreateGroupModal isOpen={modal === 'group'} onClose={() => setModal(null)} onGroupCreated={openConversation} />
      {modal === 'communities' && <CommunityDirectoryModal onClose={() => setModal(null)} onOpenChannel={(roomId) => {
        setModal(null);
        navigate('/channels/' + encodeURIComponent(roomId));
        void load();
      }} />}
      {modal === 'invite' && <JoinGroupInviteModal onClose={() => setModal(null)} onJoined={(roomId) => {
        setModal(null);
        navigate('/channels/' + encodeURIComponent(roomId));
        void load();
      }} />}
      {groupSettings && <GroupSettingsModal isOpen onClose={() => setGroupSettings(null)} conversation={groupSettings} currentUser={user} onUpdated={(updated) => {
        if (!updated) { void load(); return; }
        upsert(updated);
        setGroupSettings((previous) => previous?.id === updated.id ? updated : previous);
      }} />}
    </div>
  );
}
