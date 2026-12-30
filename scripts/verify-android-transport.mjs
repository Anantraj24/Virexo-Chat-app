import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { io as createClient } from 'socket.io-client';
import { SOCKET_EVENTS } from '@virexo/shared';
import { localVerificationEnv } from './verification-env.mjs';
import { installSyntheticEmailMailbox } from './fixtures/syntheticEmailMailbox.mjs';

Object.assign(process.env, localVerificationEnv(process.env), {
  COMMUNITIES_ENABLED: 'true',
  DIRECT_CALLS_ENABLED: 'true',
  DRAFT_SYNC_ENABLED: 'true',
  PRIVATE_MEDIA_LOCAL_ENABLED: 'true',
  SAVED_MESSAGES_ENABLED: 'true',
  PUSH_DEVICE_REGISTRATION_ENABLED: 'true',
  PUSH_WAKE_QUEUE_ENABLED: 'true',
  CALL_PUSH_WAKE_ENABLED: 'true',
  PUSH_DELIVERY_ENABLED: 'false',
  PUSH_REGISTRY_KEY: randomBytes(32).toString('base64'),
  EMAIL_PROVIDER: 'brevo',
  BREVO_API_KEY: 'synthetic-only-no-network',
  EMAIL_OTP_ENABLED: 'true',
  ACCOUNT_CLOSURE_ENABLED: 'true',
  EMAIL_OTP_SECRET: randomBytes(32).toString('hex'),
});
const guard = spawn(process.execPath, ['--test', fileURLToPath(new URL('./fixtures/syntheticEmailMailbox.test.mjs', import.meta.url))], {
  env: process.env, stdio: 'inherit',
});
const [guardStatus] = await once(guard, 'exit');
assert.equal(guardStatus, 0, 'Synthetic mailbox boundary tests failed.');
const fixtureId = randomUUID().slice(0, 8);
const ownerEmail = `native_owner_${fixtureId}@example.test`;
const peerEmail = `native_peer_${fixtureId}@example.test`;
const outsiderEmail = `native_outsider_${fixtureId}@example.test`;
const signupEmail = `native_signup_${fixtureId}@example.test`;
const blockPeerEmail = `native_blockpeer_${fixtureId}@example.test`;
const closureEmail = `native_closure_${fixtureId}@example.test`;
const callerEmail = `native_callcaller_${fixtureId}@example.test`;
const calleeEmail = `native_callcallee_${fixtureId}@example.test`;
const mailbox = installSyntheticEmailMailbox({
  nodeEnv: process.env.NODE_ENV,
  databaseUrl: process.env.DATABASE_URL,
  addresses: [ownerEmail, peerEmail, outsiderEmail, signupEmail, blockPeerEmail, closureEmail, callerEmail, calleeEmail],
});
process.once('exit', () => mailbox.close());
const [{ default: app }, { initSocketServer }, { default: prisma }, { verifyAccessToken }] = await Promise.all([
  import('../apps/api/src/app.js'),
  import('../apps/api/src/socket/socketServer.js'),
  import('../apps/api/src/config/prisma.js'),
  import('../apps/api/src/utils/token.js'),
]);
const server = http.createServer(app);
const io = initSocketServer(server);
const liveClients = [];

try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const post = async (path, payload, accessToken) => {
    const response = await globalThis.fetch(`${origin}/api/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
      body: JSON.stringify(payload),
      signal: globalThis.AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`Synthetic API setup failed (${response.status} at ${path}).`);
    return (await response.json()).data;
  };

  const password = `SyntheticTest-${randomUUID()}`;
  const create = (name) => {
    const username = `native_${name}_${fixtureId}`;
    return post('/auth/signup', { username, email: `${username}@example.test`, password });
  };
  const [owner, peer, outsider, blockPeer, closureAccount, callCaller, callCallee] = await Promise.all([create('owner'), create('peer'), create('outsider'), create('blockpeer'), create('closure'), create('callcaller'), create('callcallee')]);
  const { conversation: wakeCallRoom } = await post('/conversations/direct', { recipientId: callCallee.user.id }, callCaller.accessToken);
  await prisma.user.update({ where: { id: owner.user.id }, data: { isEmailVerified: true } });
  await prisma.user.update({ where: { id: outsider.user.id }, data: { privacySettings: { allowDirectMessages: 'none' } } });
  const { conversation } = await post('/conversations/direct', { recipientId: peer.user.id }, owner.accessToken);
  const { conversation: searchGroup } = await post('/conversations/group', {
    name: `Synthetic search group ${fixtureId}`, memberIds: [peer.user.id],
  }, owner.accessToken);
  // Earlier verification lanes share the disposable DB and may have left public spaces.
  // Deliberately seed that shape locally too, without clearing unrelated fixture rows.
  for (const visibility of ['public', 'public', 'private']) {
    await prisma.communitySpace.create({
      data: { name: `Synthetic prior ${visibility} ${randomUUID()}`, visibility,
        members: { create: { userId: peer.user.id, role: 'owner' } } },
    });
  }
  const priorPublicCommunityIds = (await prisma.communitySpace.findMany({
    where: { visibility: 'public' }, select: { id: true },
  })).map(row => row.id);
  // Exercise the same two accounts through independent Kotlin and Socket.IO sessions.
  const webOwner = await post('/auth/login', { identifier: owner.user.username, password, rememberMe: false });
  const liveMessages = [];
  const liveEdits = [];
  const liveDeletes = [];
  const liveInteractions = [];
  for (const token of [webOwner.accessToken, peer.accessToken]) {
    const messages = [];
    const client = createClient(origin, {
      transports: ['websocket'], auth: { token }, autoConnect: false, reconnection: false, forceNew: true,
    });
    liveClients.push(client);
    liveMessages.push(messages);
    const edits = [];
    const deletions = [];
    liveEdits.push(edits);
    liveDeletes.push(deletions);
    const interactions = [];
    liveInteractions.push(interactions);
    for (const eventName of [SOCKET_EVENTS.MESSAGE_REACTION_ADDED, SOCKET_EVENTS.MESSAGE_REACTION_REMOVED,
      SOCKET_EVENTS.MESSAGE_PINNED, SOCKET_EVENTS.MESSAGE_UNPINNED]) {
      client.on(eventName, (event) => {
        if (event.conversationId === conversation.id) interactions.push({ eventName, messageId: event.messageId });
      });
    }
    client.on(SOCKET_EVENTS.MESSAGE_EDITED, (event) => {
      if (event.conversationId === conversation.id) edits.push(event);
    });
    client.on(SOCKET_EVENTS.MESSAGE_DELETED, (event) => {
      if (event.conversationId === conversation.id) deletions.push(event);
    });
    client.on(SOCKET_EVENTS.MESSAGE_NEW, ({ conversationId, message }) => {
      if (conversationId === conversation.id) messages.push(message);
    });
    await new Promise((resolve, reject) => {
      const cleanup = () => {
        globalThis.clearTimeout(timer);
        client.off('connect', connected);
        client.off('connect_error', failed);
      };
      const connected = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error('Synthetic realtime session could not connect.')); };
      const timer = globalThis.setTimeout(failed, 5_000);
      client.once('connect', connected);
      client.once('connect_error', failed);
      client.connect();
    });
    const joined = await client.timeout(5_000).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId: conversation.id });
    assert.equal(joined?.success, true);
    assert.equal(joined?.conversationId, conversation.id);
  }

  const endedOwner = new Promise(resolve => liveClients[0].once('disconnect', resolve));
  const args = ['--no-daemon', '--rerun-tasks', ':transport:test'];
  if (process.env.VIREXO_GRADLE_OFFLINE === 'true') args.unshift('--offline');
  const windows = process.platform === 'win32';
  const gradle = spawn(windows ? 'cmd.exe' : './gradlew', windows ? ['/d', '/c', 'gradlew.bat', ...args] : args, {
    cwd: fileURLToPath(new URL('../apps/android/', import.meta.url)),
    env: {
      ...process.env,
      VIREXO_ANDROID_TEST_ORIGIN: origin,
      VIREXO_ANDROID_TEST_PUSH: 'true',
      VIREXO_ANDROID_TEST_USER: owner.user.username,
      VIREXO_ANDROID_TEST_PASSWORD: password,
      VIREXO_ANDROID_TEST_ROOM_ID: conversation.id,
      VIREXO_ANDROID_TEST_SEARCH_GROUP_ID: searchGroup.id,
      VIREXO_ANDROID_TEST_PRIOR_PUBLIC_COMMUNITIES: priorPublicCommunityIds.join(','),
      VIREXO_ANDROID_TEST_OTHER_SESSION: verifyAccessToken(webOwner.accessToken).sid,
      VIREXO_ANDROID_TEST_PEER_SESSION: verifyAccessToken(peer.accessToken).sid,
      VIREXO_ANDROID_TEST_OWNER_EMAIL: ownerEmail,
      VIREXO_ANDROID_TEST_PEER_EMAIL: peerEmail,
      VIREXO_ANDROID_TEST_PEER_USER: peer.user.username,
      VIREXO_ANDROID_TEST_OUTSIDER_USER: outsider.user.username,
      VIREXO_ANDROID_TEST_MAILBOX: mailbox.pathFor(ownerEmail),
      VIREXO_ANDROID_TEST_PEER_MAILBOX: mailbox.pathFor(peerEmail),
      VIREXO_ANDROID_TEST_SIGNUP_EMAIL: signupEmail,
      VIREXO_ANDROID_TEST_BLOCK_PEER_USER: blockPeer.user.username,
      VIREXO_ANDROID_TEST_CLOSURE_USER: closureAccount.user.username,
      VIREXO_ANDROID_TEST_CALLER_USER: callCaller.user.username,
      VIREXO_ANDROID_TEST_CALLEE_USER: callCallee.user.username,
      VIREXO_ANDROID_TEST_WAKE_CALL_ROOM: wakeCallRoom.id,
      VIREXO_ANDROID_TEST_RESET_MAILBOX: mailbox.resetPathFor(signupEmail),
    },
    stdio: 'inherit',
  });
  const [code] = await once(gradle, 'exit');
  assert.equal(code, 0, 'Kotlin transport verification failed');
  const expected = ['Synthetic Android network test', 'Synthetic offline item', 'Synthetic reply', 'Synthetic private image'];
  for (const received of liveMessages) {
    assert.deepEqual(received.map(({ content }) => content), expected);
    assert.equal(new Set(received.map(({ id }) => id)).size, expected.length);
    assert.ok(received.every(({ senderId }) => senderId === owner.user.id));
  }
  assert.deepEqual(liveMessages[0].map(({ id }) => id), liveMessages[1].map(({ id }) => id));
  const replyId = liveMessages[0][2].id;
  for (let index = 0; index < liveMessages.length; index++) {
    assert.equal(liveMessages[index][2].replyToId, liveMessages[index][0].id);
    assert.deepEqual(liveInteractions[index], [
      SOCKET_EVENTS.MESSAGE_REACTION_ADDED, SOCKET_EVENTS.MESSAGE_REACTION_REMOVED,
      SOCKET_EVENTS.MESSAGE_REACTION_ADDED, SOCKET_EVENTS.MESSAGE_REACTION_REMOVED,
      SOCKET_EVENTS.MESSAGE_PINNED, SOCKET_EVENTS.MESSAGE_UNPINNED,
    ].map(eventName => ({ eventName, messageId: liveMessages[index][0].id })));
    assert.deepEqual(liveEdits[index].map(({ messageId, content }) => ({ messageId, content })),
      [{ messageId: replyId, content: 'Synthetic edited reply' }]);
    assert.deepEqual(liveDeletes[index].map(({ messageId, deletionScope }) => ({ messageId, deletionScope })),
      [{ messageId: liveMessages[index][3].id, deletionScope: 'everyone' }, { messageId: replyId, deletionScope: 'everyone' }]);
    assert.equal(liveMessages[index][3].attachments.length, 1);
    assert.match(liveMessages[index][3].attachments[0].url, /^\/api\/v1\/media\/attachments\/[a-zA-Z0-9_-]+\/content$/);
  }
  assert.equal(await prisma.message.count({ where: { conversationId: conversation.id } }), 4);
  const disconnected = await Promise.race([endedOwner.then(() => true), new Promise(resolve => { const timer = globalThis.setTimeout(() => resolve(false), 5000); timer.unref(); })]);
  assert.equal(disconnected, true, 'The revoked same-account Socket.IO client must disconnect');
  assert.ok(liveClients[1].connected, 'The unrelated account remains connected');
  assert.equal(await prisma.refreshToken.count({ where: { userId: owner.user.id } }), 0, 'Kotlin sign-out must revoke the OTP session');
  const challenge = await prisma.emailLoginChallenge.findUnique({ where: { userId: owner.user.id } });
  assert.ok(challenge?.consumedAt, 'The real email code must be consumed');
  assert.equal(await prisma.emailLoginChallenge.count({ where: { userId: peer.user.id } }), 0, 'Unverified peer must not receive a challenge');
} finally {
  for (const client of liveClients) client.disconnect();
  await io.close();
  await prisma.$disconnect();
  mailbox.close();
}
