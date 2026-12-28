import { useEffect, useRef, useState, useCallback } from 'react';
import { Bell, Check, CheckCheck } from 'lucide-react';
import { useNotificationStore } from '../../store/useNotificationStore';
import { getNotificationsRequest, markNotificationAsReadRequest, markAllNotificationsAsReadRequest } from '../../api/notificationApi';
import { useToast } from '../ui/Toast';
import { Avatar } from '../ui/Avatar';
import { formatTime } from '../../lib/formatters';
import { cn } from '../../lib/utils';

export function NotificationBell() {
  const { unreadCount, notifications, setNotifications, setPagination, markAsReadLocally, markAllAsReadLocally } = useNotificationStore();
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const root = useRef(null);
  const button = useRef(null);
  const { addToast } = useToast();

  const fetchInitial = useCallback(async () => {
    setLoading(true);
    setFailed(false);
    try {
      const res = await getNotificationsRequest();
      setNotifications(res.data.notifications);
      setPagination(res.data.pagination);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, [setNotifications, setPagination]);

  useEffect(() => {
    if (!isOpen) return;
    const outside = (event) => { if (!root.current?.contains(event.target)) setIsOpen(false); };
    const escape = (event) => { if (event.key === 'Escape') { setIsOpen(false); button.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [isOpen]);

  const handleMarkAllRead = async () => {
    try {
      await markAllNotificationsAsReadRequest();
      markAllAsReadLocally();
      addToast({ message: 'All notifications marked as read' });
    } catch {
      addToast({ message: 'Failed to mark all as read', type: 'error' });
    }
  };

  const handleMarkRead = async (id) => {
    try {
      await markNotificationAsReadRequest(id);
      markAsReadLocally(id);
    } catch {
      // ignore
    }
  };

  return (
    <div className="vx-notifications" ref={root}>
      <button ref={button} type="button" className="vx-tool" aria-label="Notifications" aria-expanded={isOpen} onClick={() => {
        setIsOpen(!isOpen);
        if (!isOpen) void fetchInitial();
      }}><Bell size={18} aria-hidden="true" />{unreadCount > 0 && <span className="vx-notification-dot" />}</button>
      {isOpen && <section className="vx-notifications-panel" aria-label="Recent notifications">
      <div className="p-3 border-b border-zinc-800 flex items-center justify-between sticky top-0 bg-zinc-900/95 backdrop-blur z-10">
        <h3 className="font-semibold text-zinc-100">Notifications</h3>
        {unreadCount > 0 && (
          <button
            onClick={handleMarkAllRead}
            className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1"
          >
            <CheckCheck className="w-3 h-3" />
            Mark all read
          </button>
        )}
      </div>

      <div className="overflow-y-auto p-2 space-y-1">
        {loading ? (
          <div className="text-center p-4 text-xs text-zinc-500">Loading...</div>
        ) : failed ? (
          <div className="vx-list-state">Could not load notifications. <button type="button" onClick={fetchInitial}>Retry</button></div>
        ) : notifications.length === 0 ? (
          <div className="text-center p-4 text-xs text-zinc-500">No notifications</div>
        ) : (
          notifications.map((notif) => (
            <div
              key={notif.id}
              onClick={() => {
                if (!notif.isRead) handleMarkRead(notif.id);
              }}
              className={cn(
                "p-2 rounded-lg cursor-pointer flex gap-3 transition-colors group",
                notif.isRead ? "hover:bg-zinc-800/50 opacity-70" : "bg-indigo-500/10 hover:bg-indigo-500/20"
              )}
            >
              <div className="pt-1">
                <Avatar name={notif.actor?.displayName || notif.actor?.username || 'System'} src={notif.actor?.avatarUrl} size="sm" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm text-zinc-200">
                  <span className="font-semibold text-zinc-100">{notif.actor?.displayName || notif.actor?.username}</span>{' '}
                  {notif.content}
                </p>
                <div className="flex items-center justify-between mt-1">
                  <span className="text-xs text-zinc-500">{formatTime(notif.createdAt)}</span>
                  {!notif.isRead && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleMarkRead(notif.id);
                      }}
                      aria-label="Mark notification read"
                      className="text-indigo-400"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
      </section>}
    </div>
  );
}
