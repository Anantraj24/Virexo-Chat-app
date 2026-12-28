import { useEffect } from 'react';
import { sendMessageRequest } from '../api/messageApi';
import { listQueuedTexts, removeQueuedText } from '../lib/messageOutbox';
import { useAuthStore } from '../store/useAuthStore';

const RETRY_MS = [1500, 4000, 12000];

export function useBackgroundTextOutbox({ accountId, activeRoom, online, onFlushed }) {
  const token = useAuthStore((state) => state.accessToken);

  useEffect(() => {
    if (!accountId || !online || !token) return;
    const controller = new AbortController();
    let timer;
    let retries = 0;
    const activeAccount = () => {
      const auth = useAuthStore.getState();
      return !controller.signal.aborted && auth.user?.id === accountId && auth.accessToken === token;
    };

    async function flush() {
      if (!activeAccount()) return;
      let entries;
      try {
        entries = await listQueuedTexts(accountId);
      } catch {
        return;
      }

      let sent = 0;
      let retry = false;
      const blockedRooms = new Set();
      for (const { conversationId, idempotencyKey, content, replyTo } of entries) {
        if (!activeAccount()) break;
        if (conversationId === activeRoom || blockedRooms.has(conversationId)) continue;
        try {
          await sendMessageRequest({ conversationId, idempotencyKey, content, replyTo }, {
            headers: { Authorization: `Bearer ${token}` }, signal: controller.signal, skipAuthRefresh: true,
          });
          await removeQueuedText(accountId, idempotencyKey);
          sent += 1;
        } catch (error) {
          if (!activeAccount() || error?.status === 401) break;
          blockedRooms.add(conversationId);
          if (!error?.status || error.status === 429 || error.status >= 500) retry = true;
        }
      }

      if (!activeAccount()) return;
      if (sent) onFlushed();
      if (retry && retries < RETRY_MS.length) timer = setTimeout(flush, RETRY_MS[retries++]);
    }

    void flush();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [accountId, activeRoom, online, onFlushed, token]);
}
