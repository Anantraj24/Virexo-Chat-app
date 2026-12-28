export function openPeerMedia({ localStream, send, onTrack, onState, onError, rtcConfig = {} }) {
  const peer = new RTCPeerConnection(rtcConfig);
  const buffered = [];
  let disposed = false;
  let chain = Promise.resolve();
  const report = (failure) => { if (!disposed) onError(failure); };

  peer.addEventListener('track', (event) => { if (!disposed) onTrack(event); });
  peer.addEventListener('connectionstatechange', () => { if (!disposed) onState(peer.connectionState); });
  peer.addEventListener('icecandidate', ({ candidate }) => {
    if (!disposed && candidate) void Promise.resolve().then(() => send('ice', candidate.toJSON())).catch(report);
  });
  for (const track of localStream.getTracks()) peer.addTrack(track, localStream);

  function enqueue(step) {
    if (disposed) return Promise.resolve();
    const operation = chain.then(() => disposed ? undefined : step());
    chain = operation.catch(report);
    return chain;
  }

  async function describe(kind) {
    const description = kind === 'offer' ? await peer.createOffer() : await peer.createAnswer();
    if (disposed) return;
    await peer.setLocalDescription(description);
    if (!disposed) await send(kind, { sdp: peer.localDescription.sdp });
  }

  return {
    offer: () => enqueue(() => describe('offer')),
    receive(kind, data) {
      return enqueue(async () => {
        if (kind === 'ice') {
          if (peer.remoteDescription) await peer.addIceCandidate(data);
          else if (buffered.length < 128) buffered.push(data);
          return;
        }
        if (!['offer', 'answer'].includes(kind)) return;
        if (peer.remoteDescription) return; // One negotiation; reconnect is a new call.
        await peer.setRemoteDescription({ type: kind, sdp: data.sdp });
        while (buffered.length && !disposed) await peer.addIceCandidate(buffered.shift());
        if (kind === 'offer' && !disposed) await describe('answer');
      });
    },
    setEnabled(kind, enabled) {
      for (const track of localStream.getTracks()) if (track.kind === kind) track.enabled = Boolean(enabled);
    },
    close() {
      if (disposed) return;
      disposed = true;
      buffered.length = 0;
      peer.close();
      for (const track of localStream.getTracks()) track.stop();
    },
  };
}
