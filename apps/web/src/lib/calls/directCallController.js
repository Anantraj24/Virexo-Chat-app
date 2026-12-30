import { SOCKET_EVENTS } from '@virexo/shared';
import { checkIncomingCallWake, actOnDirectCall, getDirectCall, getDirectCallIce, getOpenDirectCall, startDirectCall } from '../../api/callApi.js';
import { openPeerMedia } from './peerMedia.js';

export function directCallController({ socket, userId, render }) {
  let current = null;
  let local = null;
  let peer = null;
  let remote = null;
  let state = 'initial';
  let error = '';
  let busy = false;
  let disposed = false;
  let mute = false;
  let video = false;
  let ringingTimer;
  let connectTimer;
  let disconnectTimer;
  let captureRevision = 0;
  let pendingId = null;
  let negotiating = null;
  let refreshIndex = 0;
  const waitingSignals = [];
  const abort = new AbortController();

  const publish = () => {
    if (disposed) return;
    render({
      view: current && { ...current, incoming: current.calleeId === userId },
      stream: remote, state, error, busy, mute, video,
    });
  };

  function clearMedia() {
    clearTimeout(connectTimer);
    clearTimeout(disconnectTimer);
    captureRevision += 1;
    if (peer) peer.close();
    else if (local) for (const track of local.getTracks()) track.stop();
    local = null;
    peer = null;
    remote = null;
    pendingId = null;
    negotiating = null;
    waitingSignals.length = 0;
    mute = false;
    video = false;
    state = 'initial';
  }

  function update(next) {
    if (disposed) return;
    clearTimeout(ringingTimer);
    if (!next || next.state === 'ended') {
      clearMedia();
      current = null;
      publish();
      return;
    }
    if (next.state === 'active' && (!local || !next.selectedSession)) {
      clearMedia();
      // A different tab/device already took this call; never silently restart a camera.
      current = null;
      publish();
      return;
    }
    current = next;
    if (next.state === 'ringing') {
      ringingTimer = setTimeout(() => {
        if (current?.id === next.id && current.state === 'ringing') refresh(next.id);
      }, Math.min(30_500, Math.max(250, next.ringExpiresAt - Date.now() + 250)));
    }
    if (next.state === 'active' && next.selectedSession && !peer && !negotiating && local) {
      void negotiate(next);
    }
    publish();
  }

  async function negotiate(next) {
    try {
      state = 'connecting';
      const request = { id: next.id };
      negotiating = request;
      pendingId = next.id;
      publish();
      const response = await getDirectCallIce(next.id, abort.signal);
      if (disposed || negotiating !== request || !local || current?.id !== next.id) return;
      peer = openPeerMedia({
        localStream: local,
        rtcConfig: response.data.ice,
        send: async (kind, description) => {
          if (!socket.connected) throw new Error('Connection ended.');
          const ack = await socket.timeout(5_000).emitWithAck(SOCKET_EVENTS.CALL_SIGNAL, {
            callId: next.id, kind, description,
          });
          if (!ack?.success) throw new Error('Call signaling was interrupted.');
        },
        onTrack: (event) => {
          if (event.streams[0]) remote = event.streams[0];
          publish();
        },
        onState: (connection) => {
          state = connection;
          clearTimeout(disconnectTimer);
          if (connection === 'connected') clearTimeout(connectTimer);
          if (connection === 'disconnected') {
            disconnectTimer = setTimeout(() => { void end('Call media disconnected.'); }, 8_000);
          }
          if (connection === 'failed') void end('Could not connect call media.');
          publish();
        },
        onError: () => { void end('Could not connect call media.'); },
      });
      for (const signal of waitingSignals.splice(0)) void peer.receive(signal.kind, signal.description);
      if (next.callerId === userId) void peer.offer();
      connectTimer = setTimeout(() => { void end('Could not connect call media.'); }, 20_000);
    } catch {
      if (!disposed && current?.id === next.id && negotiating?.id === next.id) {
        void end('Could not configure the media connection.');
      }
    }
  }

  function onSignal(signal) {
    if (disposed || !signal || (signal.callId !== current?.id && signal.callId !== pendingId)) return;
    if (peer) void peer.receive(signal.kind, signal.description);
    else if (local && waitingSignals.length < 128) waitingSignals.push(signal);
  }

  async function refresh(callId) {
    const index = ++refreshIndex;
    try {
      const response = callId ? await getDirectCall(callId, abort.signal) : await getOpenDirectCall(abort.signal);
      if (index !== refreshIndex || disposed) return;
      const next = response.data.call;
      if (current && next?.id !== current.id && callId) return;
      update(next);
    } catch {
      if (!disposed && index === refreshIndex && current) {
        error = 'Could not confirm call status.';
        publish();
      }
    }
  }

  function changed({ callId } = {}) {
    if (typeof callId === 'string') void refresh(callId);
  }

  async function requestMedia(kind) {
    if (!navigator.mediaDevices?.getUserMedia || !globalThis.RTCPeerConnection) return false;
    const revision = ++captureRevision;
    try {
      const captured = await navigator.mediaDevices.getUserMedia({ audio: true, video: kind === 'video' });
      if (disposed || revision !== captureRevision) {
        for (const track of captured.getTracks()) track.stop();
        return false;
      }
      local = captured;
      return true;
    } catch { return false; }
  }

  async function start(conversationId, kind) {
    if (busy || disposed || current) return;
    if (!socket.connected) { error = 'Connect to Virexo before calling.'; publish(); return; }
    busy = true;
    error = '';
    publish();
    try {
      if (!await requestMedia(kind)) throw new Error('Allow microphone access and, for video, camera access.');
      const created = await startDirectCall(conversationId, kind);
      if (disposed) return;
      current = created.data.call;
      await refresh(current.id);
    } catch (failure) {
      error = failure.response?.data?.error?.message || failure.message;
      clearMedia();
    } finally { busy = false; publish(); }
  }

  async function accept() {
    if (busy || disposed || !current || current.calleeId !== userId || current.state !== 'ringing') return;
    const next = current;
    busy = true;
    error = '';
    publish();
    try {
      if (!await requestMedia(next.kind)) throw new Error('Allow microphone access and, for video, camera access.');
      pendingId = next.id;
      const accepted = await actOnDirectCall(next.id, 'accept');
      update(accepted.data.call);
    } catch (failure) {
      error = failure.response?.data?.error?.message || failure.message;
      clearMedia();
      await refresh(next.id);
    } finally { busy = false; publish(); }
  }

  async function end(reason = '') {
    const next = current;
    if (!next || disposed) return;
    const action = next.state === 'active' ? 'hangup' : next.callerId === userId ? 'cancel' : 'decline';
    current = null;
    clearMedia(); // Release devices immediately, even when the server is unreachable.
    error = reason;
    publish();
    try { await actOnDirectCall(next.id, action); }
    catch { if (!disposed) { error = reason || 'Disconnected locally. The server could not confirm the call ended.'; publish(); } }
  }

  function onDisconnect() {
    if (current) void end('Connection lost. Start a new call when you reconnect.');
  }

  async function onCallWake(event) {
    if (event.data?.kind !== 'open_call_update' || disposed || current || busy) return;
    try {
      const { data } = await checkIncomingCallWake(abort.signal);
      if (!disposed && !current && !busy && data?.available === true && data.expiresAt > Date.now()
          && typeof data.callId === 'string') await refresh(data.callId);
    } catch { /* No notification-driven call UI without verified eligibility. */ }
  }
  const serviceWorker = globalThis.navigator?.serviceWorker;
  serviceWorker?.addEventListener('message', onCallWake);

  const onConnect = () => { void refresh(); };
  socket.on(SOCKET_EVENTS.CALL_CHANGED, changed);
  socket.on(SOCKET_EVENTS.CALL_SIGNAL, onSignal);
  socket.on('connect', onConnect);
  socket.on('disconnect', onDisconnect);
  if (socket.connected) onConnect();

  return {
    start, accept, end,
    setMute(value) { mute = value; peer?.setEnabled('audio', !value); publish(); },
    setVideo(value) { video = value; peer?.setEnabled('video', !value); publish(); },
    dispose() {
      disposed = true;
      abort.abort();
      clearTimeout(ringingTimer);
      clearMedia();
      socket.off(SOCKET_EVENTS.CALL_CHANGED, changed);
      socket.off(SOCKET_EVENTS.CALL_SIGNAL, onSignal);
      serviceWorker?.removeEventListener('message', onCallWake);
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
    },
  };
}
