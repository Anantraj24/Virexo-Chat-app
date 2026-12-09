import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { apiClient } from '../api/axiosClient';
import { useAuthStore } from '../store/useAuthStore';
import { Avatar } from './ui/Avatar';

const tabs = [['messages','Messages'],['users','People'],['conversations','Chats']];

function resultPresentation(row, tab, currentUserId) {
  if (tab === 'messages') {
    return {
      name: row.conversation?.name || row.sender?.displayName || row.sender?.username || 'Message',
      description: row.content || 'Attachment',
      avatar: row.sender?.avatarUrl,
    };
  }
  if (tab === 'users') return { name: row.displayName || row.username, description: `@${row.username}`, avatar: row.avatarUrl };
  const isDirect = row.type === 'direct';
  const peer = isDirect ? row.members?.map((member) => member.user).find((member) => member && member.id !== currentUserId) : null;
  return { name: row.name || peer?.displayName || peer?.username || 'Direct message', description: isDirect ? 'Direct chat' : 'Group chat', avatar: peer?.avatarUrl || row.avatarUrl };
}

export default function SearchModal({ isOpen, onClose, onJumpToMessage, onStartConversation }) {
  const userId = useAuthStore((state) => state.user?.id);
  const dialog = useRef(null);
  const field = useRef(null);
  const [query, setQuery] = useState('');
  const [tab, setTab] = useState('messages');
  const [results, setResults] = useState([]);
  const [state, setState] = useState('idle');
  const text = query.trim();

  useEffect(() => {
    if (isOpen && !dialog.current?.open) {
      dialog.current?.showModal();
      field.current?.focus();
    } else if (!isOpen && dialog.current?.open) {
      dialog.current.close();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || text.length < 2) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      setState('loading');
      try {
        const response = await apiClient.get(`/api/v1/search/${tab}`, { params: { q: text, limit: 20 }, signal: request.signal });
        if (!request.signal.aborted) {
          setResults(response.data?.[tab] || []);
          setState('loaded');
        }
      } catch {
        if (!request.signal.aborted) {
          setResults([]);
          setState('error');
        }
      }
    }, 300);
    return () => { clearTimeout(timer); request.abort(); };
  }, [isOpen, tab, text]);

  function changeQuery(value) {
    if (value.trim() !== text) {
      setResults([]);
      setState(value.trim().length >= 2 ? 'loading' : 'idle');
    }
    setQuery(value);
  }

  function changeTab(key) {
    if (tab === key) return;
    setResults([]);
    setTab(key);
    setState(text.length >= 2 ? 'loading' : 'idle');
  }

  function close(event) {
    event?.preventDefault();
    changeQuery('');
    setTab('messages');
    onClose();
  }

  return (
    <dialog ref={dialog} className="vx-search-dialog" aria-labelledby="vx-search-title"
      onCancel={close} onClick={(event) => { if (event.target === dialog.current) close(); }}>
      <div className="vx-search-content">
        <header><h2 id="vx-search-title">Search Virexo</h2><button type="button" className="vx-icon" aria-label="Close search" onClick={close}><X size={21} aria-hidden="true" /></button></header>
        <label className="vx-filter-search"><Search size={19} aria-hidden="true" /><span className="sr-only">Search messages, people and chats</span><input ref={field} type="search" placeholder="Find messages, people or chats" maxLength={100} value={query} onChange={(event) => changeQuery(event.target.value)} /></label>
        <div className="vx-filters" aria-label="Search category">
          {tabs.map(([key, label]) => <button type="button" key={key} aria-pressed={tab === key} onClick={() => changeTab(key)}>{label}</button>)}
        </div>
        <div className="vx-search-results" aria-busy={state === 'loading'}>
          {state === 'idle' && <p>Type at least two characters to search.</p>}
          {state === 'loading' && <p role="status">Searching…</p>}
          {state === 'error' && <p role="alert">Search is unavailable right now. Try a different query or check your connection.</p>}
          {state === 'loaded' && results.length === 0 && <p role="status">No results found.</p>}
          {state === 'loaded' && results.map((row) => {
            const display = resultPresentation(row, tab, userId);
            return (
              <button type="button" className="vx-chat-row" key={row.id} onClick={() => {
                if (tab === 'messages') onJumpToMessage(row.conversation?.id || row.conversationId, row.id);
                else onStartConversation(row.id, tab === 'conversations');
                close();
              }}>
                <Avatar name={display.name} src={display.avatar} size="md" />
                <span className="vx-chat-row-content"><strong>{display.name}</strong><span>{display.description}</span></span>
              </button>
            );
          })}
        </div>
      </div>
    </dialog>
  );
}
