import { Buffer } from 'node:buffer';
import console from 'node:console';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { randomBytes, randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import pg from 'pg';
import { io as createClient } from 'socket.io-client';
import { SOCKET_EVENTS } from '@virexo/shared';
import { localVerificationEnv } from './verification-env.mjs';

const host = '127.0.0.1';
function run(command, args, env) {
  const result = spawnSync(command, args, { stdio: 'inherit', env, timeout: 90_000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Local setup/cleanup command failed.');
}

function bind(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host, () => resolve(server.address().port));
  });
}

const nearestRank = (sorted, percentile) => (
  sorted.length ? Number(sorted[Math.ceil(sorted.length * percentile / 100) - 1].toFixed(2)) : null
);
const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { samples: sorted.length, p50: nearestRank(sorted, 50), p95: nearestRank(sorted, 95), p99: nearestRank(sorted, 99) };
};

async function waitUntil(check, limit = 5_000) {
  const end = performance.now() + limit;
  while (!check() && performance.now() < end) await wait(10);
}

async function connect(client, conversationId) {
  const started = performance.now();
  await new Promise((resolve, reject) => {
    const clean = () => {
      clearTimeout(timer);
      client.off('connect', ready);
      client.off('connect_error', failed);
    };
    const ready = () => { clean(); resolve(); };
    const failed = () => { clean(); reject(new Error('Benchmark client could not connect.')); };
    const timer = setTimeout(failed, 5_000);
    client.once('connect', ready);
    client.once('connect_error', failed);
    client.connect();
  });
  const ack = await client.timeout(5_000).emitWithAck(SOCKET_EVENTS.JOIN_CONVERSATION, { conversationId });
  if (!ack.success || ack.conversationId !== conversationId) throw new Error('Benchmark client could not join its fixture room.');
  return performance.now() - started;
}

function sendFixtureMessage(origin, token, payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const outgoing = request(`${origin}/api/v1/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (incoming) => {
      incoming.setEncoding('utf8');
      let raw = '';
      incoming.on('data', (chunk) => { raw += chunk; });
      incoming.once('error', reject);
      incoming.once('end', () => {
        try { resolve({ status: incoming.statusCode, result: JSON.parse(raw) }); }
        catch (error) { reject(error); }
      });
    });
    outgoing.setTimeout(10_000, () => outgoing.destroy(new Error('Local request timed out.')));
    outgoing.once('error', reject);
    outgoing.end(body);
  });
}

function fetchFixtureHistory(origin, token, roomId, boundary = null) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const suffix = boundary ? `&cursor=${encodeURIComponent(boundary.nextCursor)}&cursorId=${encodeURIComponent(boundary.nextCursorId)}` : '';
    const outgoing = request(`${origin}/api/v1/messages/conversation/${roomId}?limit=50${suffix}`, {
      method: 'GET', headers: { Authorization: `Bearer ${token}` },
    }, incoming => {
      incoming.setEncoding('utf8');
      let raw = '';
      incoming.on('data', chunk => { raw += chunk; });
      incoming.once('error', reject);
      incoming.once('end', () => {
        try {
          const { data } = JSON.parse(raw);
          if (incoming.statusCode !== 200 || !Array.isArray(data?.messages) ||
              data.messages.length !== 50 || data.messages.some(item => item.conversationId !== roomId) ||
              !data.pagination?.nextCursor || !data.pagination?.nextCursorId) throw new Error('Unexpected history page');
          resolve({ data, ms: performance.now() - start });
        } catch (error) { reject(error); }
      });
    });
    outgoing.setTimeout(10_000, () => outgoing.destroy(new Error('Local history timed out.')));
    outgoing.once('error', reject);
    outgoing.end();
  });
}

function syntheticPng() {
  // Uncompressed RGB pixels generated locally; no user or external media.
  const crc32 = data => {
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (name, data) => {
    const tag = Buffer.from(name);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(Buffer.concat([tag, data])));
    return Buffer.concat([length, tag, data, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(256, 0); header.writeUInt32BE(256, 4);
  header[8] = 8; header[9] = 2;
  const pixels = Buffer.alloc(256 * (1 + 256 * 3));
  for (let row = 0; row < 256; row++) {
    for (let offset = 1; offset <= 256 * 3; offset++) pixels[row * 769 + offset] = (row + offset) % 256;
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

function localBytes(origin, token, path, { method = 'GET', body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const outgoing = request(origin + path, {
      method, headers: { Authorization: `Bearer ${token}`, ...headers },
    }, incoming => {
      const chunks = [];
      incoming.on('data', chunk => chunks.push(chunk));
      incoming.once('error', reject);
      incoming.once('end', () => resolve({ status: incoming.statusCode, body: Buffer.concat(chunks),
        headers: incoming.headers, ms: performance.now() - start }));
    });
    outgoing.setTimeout(15_000, () => outgoing.destroy(new Error('Local private-media request timed out.')));
    outgoing.once('error', reject);
    outgoing.end(body);
  });
}

async function uploadFixture(origin, token, roomId, png) {
  const boundary = `virexo-fixture-${randomUUID()}`;
  const prefix = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="fixture.png"\r\nContent-Type: image/png\r\n\r\n`);
  const body = Buffer.concat([prefix, png, Buffer.from(`\r\n--${boundary}--\r\n`)]);
  const response = await localBytes(origin, token, `/api/v1/media/conversations/${roomId}/drafts`, {
    method: 'POST', body, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`,
      'Content-Length': body.length },
  });
  if (response.status !== 201) throw new Error(`Synthetic media draft was not accepted: ${response.status}`);
  const draftId = JSON.parse(response.body.toString('utf8')).data?.draft?.id;
  if (!draftId) throw new Error('Synthetic media draft missing its identifier.');
  return { draftId, ms: response.ms };
}

async function measure({ size, prisma, origin, generateAccessToken, multiRoom, pacedHistory, pacedMedia }) {
  const key = randomUUID().slice(0, 8);
  const roomCount = multiRoom ? 5 : 1;
  const users = await prisma.user.createManyAndReturn({
    data: Array.from({ length: size }, (_, index) => ({
      username: `bench_${key}_${index}`, email: `bench_${key}_${index}@example.test`, passwordHash: 'synthetic-fixture-no-login',
    })),
  });
  const roomUsers = Array.from({ length: roomCount }, (_, room) => users.filter((_, index) => index % roomCount === room));
  const rooms = await Promise.all(roomUsers.map((members, room) => prisma.conversation.create({
    data: { name: `Synthetic delivery fixture ${room + 1}`, type: 'group', members: { create: members.map((user, index) => ({
      userId: user.id, role: index === 0 ? 'owner' : 'member',
    })) } },
  })));
  const seedCount = pacedHistory ? 500 : 0;
  if (seedCount) {
    const historyTime = Date.now() - 3_600_000;
    await prisma.message.createMany({ data: rooms.flatMap((room, index) =>
      Array.from({ length: seedCount }, (_, sequence) => ({
        conversationId: room.id, senderId: roomUsers[index][sequence % roomUsers[index].length].id,
        content: `History seed ${key} ${index} ${sequence}`, createdAt: new Date(historyTime + sequence * 1000),
      }))) });
  }
  const tokens = users.map((user) => generateAccessToken(user));
  const clients = tokens.map((token) => createClient(origin, {
    autoConnect: false, reconnection: false, forceNew: true, transports: ['websocket'], auth: { token },
  }));
  const outgoing = new Map();
  let unexpected = 0;
  let errors = 0;
  const responseStatuses = {};
  for (const [index, client] of clients.entries()) {
    client.on(SOCKET_EVENTS.MESSAGE_NEW, ({ conversationId, message }) => {
      const tracked = outgoing.get(message?.content);
      if (!tracked || conversationId !== tracked.roomId || conversationId !== rooms[index % roomCount].id) {
        unexpected += 1;
        return;
      }
      if (tracked.receipts.has(index)) { tracked.duplicates += 1; return; }
      tracked.receipts.set(index, { ms: performance.now() - tracked.started, id: message.id });
    });
    client.on('connect_error', () => { errors += 1; });
  }

  const send = async (index, phase, draftId = null) => {
    const room = index % roomCount;
    const content = `Delivery fixture ${key} ${phase} ${index}`;
    const tracked = {
      started: performance.now(), receipts: new Map(), duplicates: 0,
      roomId: rooms[room].id, expected: roomUsers[room].length, id: null,
    };
    outgoing.set(content, tracked);
    try {
      const { status, result } = await sendFixtureMessage(origin, tokens[index], {
        conversationId: tracked.roomId, content, idempotencyKey: randomUUID(),
        ...(draftId ? { attachments: [{ draftId }] } : {}),
      });
      responseStatuses[status] = (responseStatuses[status] ?? 0) + 1;
      if (status === 201 && result.data?.message?.id) {
        tracked.id = result.data.message.id;
        if (draftId) tracked.attachment = result.data.message.attachments?.[0];
      }
      else {
        errors += 1;
        console.error('Benchmark message was not accepted', status, result.error?.code ?? '');
      }
    } catch (error) {
      errors += 1;
      console.error('Benchmark local request failed', error.code ?? error.name);
    }
    await waitUntil(() => tracked.receipts.size === tracked.expected);
    return tracked;
  };

  try {
    const initial = await Promise.all(clients.map((client, index) => connect(client, rooms[index % roomCount].id)));
    const rssStart = process.memoryUsage().rss;
    const cpuStart = process.cpuUsage();
    const workloadStart = performance.now();
    const allReconnects = [];
    const historyMs = [];
    const uploadMs = [];
    const downloadMs = [];
    const png = pacedMedia ? syntheticPng() : null;
    const dbConnections = [];
    const rssSamples = [rssStart];
    async function sample() {
      const [row] = await prisma.$queryRaw`SELECT COUNT(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND backend_type = 'client backend'`;
      dbConnections.push(row.count);
      rssSamples.push(process.memoryUsage().rss);
    }
    async function reconnectBurst(count) {
      const selected = clients.map((client, index) => ({ client, index })).slice(-count);
      selected.forEach(({ client }) => client.disconnect());
      await wait(250);
      const result = await Promise.all(selected.map(({ client, index }) => connect(client, rooms[index % roomCount].id)));
      allReconnects.push(...result);
      return result;
    }
    if (pacedHistory) {
      const membersPerRoom = size / roomCount;
      for (let wave = 0; wave < 24; wave++) {
        const start = performance.now();
        const writers = Array.from({ length: roomCount * 2 }, (_, index) =>
          ((wave * 2 + Math.floor(index / roomCount)) % membersPerRoom) * roomCount + index % roomCount);
        const writes = Promise.all(writers.map(index => send(index, wave)));
        // Read real two-page histories concurrently with writes every fourth wave.
        // The older cursor must not repeat a message from the first page.
        const reads = wave % 4 === 0 ? Promise.all(rooms.map(async (room, index) => {
          const first = await fetchFixtureHistory(origin, tokens[index], room.id);
          const next = await fetchFixtureHistory(origin, tokens[index], room.id, first.data.pagination);
          const ids = new Set(first.data.messages.map(message => message.id));
          if (next.data.messages.some(message => ids.has(message.id))) throw new Error('History page overlap');
          historyMs.push(first.ms, next.ms);
        })) : Promise.resolve();
        const media = pacedMedia && wave === 12
          ? Promise.all(Array.from({ length: roomCount * 2 }, async (_, index) => {
            const roomIdx = index % roomCount;
            const room = rooms[roomIdx];
            const { draftId, ms } = await uploadFixture(origin, tokens[index], room.id, png);
            uploadMs.push(ms);
            const tracked = await send(index, 'media', draftId);
            const attachment = tracked.attachment;
            if (!attachment?.id || attachment.url !== `/api/v1/media/attachments/${attachment.id}/content`)
              throw new Error('Protected attachment was not published.');
            const peerIdx = (index + roomCount) % size;
            const outsiderIdx = (roomIdx + 1) % roomCount;
            const [allowed, denied] = await Promise.all([
              localBytes(origin, tokens[peerIdx], attachment.url),
              localBytes(origin, tokens[outsiderIdx], attachment.url),
            ]);
            if (allowed.status !== 200 || !allowed.body.equals(png) ||
                !String(allowed.headers['cache-control']).includes('no-store') || denied.status !== 404)
              throw new Error('Private attachment authorization or byte validation failed.');
            downloadMs.push(allowed.ms);
          })) : Promise.resolve();
        await Promise.all([writes, reads, media]);
        await sample();
        if ((wave + 1) % 8 === 0) await reconnectBurst(Math.max(5, size / 5));
        await wait(Math.max(0, 750 - (performance.now() - start)));
      }
    } else if (multiRoom) {
      for (let wave = 0; wave < 2; wave++) {
        // Two writers per room, sharing neither an account nor a client message key.
        await Promise.all(Array.from({ length: roomCount * 2 }, (_, index) => send(index, wave)));
      }
    } else {
      for (let i = 0; i < 5; i += 1) await send(i, 0);
    }
    const rejoinCount = multiRoom ? roomCount : Math.max(2, size / 10);
    if (!pacedHistory) await reconnectBurst(rejoinCount);
    const final = multiRoom
      ? await Promise.all(Array.from({ length: roomCount }, (_, index) => send(index, pacedHistory ? 'final' : 2)))
      : [await send(5, 1)];
    await wait(250); // bounded duplicate observation window
    if (pacedHistory) await sample();
    const workloadMs = performance.now() - workloadStart;
    const cpu = process.cpuUsage(cpuStart);

    const deliveries = [...outgoing.values()].flatMap(({ receipts }) => [...receipts.values()]);
    const expectedDeliveries = [...outgoing.values()].reduce((count, row) => count + row.expected, 0);
    const persisted = await prisma.message.findMany({
      where: { conversationId: { in: rooms.map(({ id }) => id) },
        ...(seedCount ? { content: { startsWith: `Delivery fixture ${key} ` } } : {}) },
      select: { id: true, content: true, conversationId: true },
    });
    const persistedMismatch = persisted.length !== outgoing.size ||
      persisted.some(({ id, content, conversationId }) => {
        const tracked = outgoing.get(content);
        return tracked?.id !== id || tracked.roomId !== conversationId;
      });
    const wrongDeliveryIds = [...outgoing.values()].reduce((count, tracked) => (
      count + [...tracked.receipts.values()].filter(({ id }) => id !== tracked.id).length
    ), 0);
    const row = {
      connectedClients: size,
      activeRooms: roomCount,
      submittedWrites: outgoing.size,
      initialConnectAndJoinMs: stats(initial),
      deliveryMs: stats(deliveries.map(({ ms }) => ms)),
      reconnectAndRejoinMs: stats(allReconnects),
      ...(pacedHistory ? {
        seededHistoryRows: seedCount * roomCount,
        historyPageMs: stats(historyMs),
        databaseConnectionSamples: dbConnections.length,
        databaseConnectionsMaxObserved: Math.max(...dbConnections),
        processRssMaxSampledMiB: Number((Math.max(...rssSamples) / 1024 ** 2).toFixed(1)),
        writesPerSecond: Number((outgoing.size * 1000 / workloadMs).toFixed(2)),
        deliveriesPerSecond: Number((deliveries.length * 1000 / workloadMs).toFixed(2)),
      } : {}),
      ...(pacedMedia ? { mediaUploads: uploadMs.length, fixtureImageBytes: png.length,
        mediaUploadMs: stats(uploadMs), authorizedMediaDownloadMs: stats(downloadMs) } : {}),
      postReconnectMissingClients: final.reduce((sum, row) => sum + row.expected - row.receipts.size, 0),
      expectedDeliveries,
      missingDeliveries: expectedDeliveries - deliveries.length,
      duplicateDeliveries: [...outgoing.values()].reduce((count, message) => count + message.duplicates, 0),
      unexpectedDeliveries: unexpected,
      wrongDeliveryIds,
      persistedMismatch,
      errors,
      responseStatuses,
      workloadMs: Math.round(workloadMs),
      processCpuMs: Math.round((cpu.user + cpu.system) / 1000),
      processRssBeforeMiB: Number((rssStart / 1024 ** 2).toFixed(1)),
      processRssAfterMiB: Number((process.memoryUsage().rss / 1024 ** 2).toFixed(1)),
    };
    console.log('VIREXO_BENCHMARK', JSON.stringify(row));
    return row.missingDeliveries || row.duplicateDeliveries || row.unexpectedDeliveries ||
      row.wrongDeliveryIds || row.persistedMismatch || row.errors;
  } finally { for (const client of clients) client.disconnect(); }
}

async function main() {
  // The caller can only choose the local PostgreSQL binaries, never a network target.
  const [postgresBin, mode, extra] = process.argv.slice(2);
  const pacedMedia = mode === '--paced-media';
  const pacedHistory = mode === '--paced-history' || pacedMedia;
  const multiRoom = mode === '--multi-room' || pacedHistory;
  if (!postgresBin || !isAbsolute(postgresBin) || extra !== undefined || (mode !== undefined && !multiRoom)) {
    throw new Error('Usage: node scripts/benchmark-local-chat.mjs /absolute/path/to/postgres/bin [--multi-room|--paced-history|--paced-media]');
  }
  if (['.env', 'apps/api/.env'].some(existsSync)) throw new Error('Use a clean checkout without local environment files.');
  const temp = mkdtempSync(join(tmpdir(), 'virexo-chat-bench-'));
  const data = join(temp, 'postgres');
  const pwfile = join(temp, 'password');
  const password = randomBytes(24).toString('hex');
  const pgCtl = join(postgresBin, 'pg_ctl');
  const safePath = { PATH: process.env.PATH, HOME: temp };
  let pgStarted = false;
  let io;
  let prisma;
  try {
    writeFileSync(pwfile, password + '\n', { mode: 0o600 });
    const reservation = createServer();
    const pgPort = await bind(reservation);
    await new Promise((resolve, reject) => reservation.close((error) => error ? reject(error) : resolve()));
    run(join(postgresBin, 'initdb'), ['-D', data, '-U', 'postgres', '-A', 'scram-sha-256', '--pwfile', pwfile], safePath);
    rmSync(pwfile);
    run(pgCtl, ['-D', data, '-l', join(temp, 'pg.log'), '-o', `-h ${host} -p ${pgPort} -k ''`, '-w', 'start'], safePath);
    pgStarted = true;

    const base = `postgresql://postgres:${password}@${host}:${pgPort}`;
    const admin = new pg.Client({ connectionString: `${base}/postgres`, connectionTimeoutMillis: 5_000 });
    await admin.connect();
    try { await admin.query('CREATE DATABASE virexo_test'); } finally { await admin.end(); }
    const local = localVerificationEnv({ ...safePath, DATABASE_URL: `${base}/virexo_test` });
    if (pacedMedia) local.PRIVATE_MEDIA_LOCAL_ENABLED = 'true';
    const prismaCli = 'node_modules/prisma/build/index.js';
    run(process.execPath, [prismaCli, 'generate', '--config', 'apps/api/prisma.config.ts'], local);
    run(process.execPath, [prismaCli, 'migrate', 'deploy', '--config', 'apps/api/prisma.config.ts'], local);

    for (const variable of Object.keys(process.env)) delete process.env[variable];
    Object.assign(process.env, local);
    const [{ default: app }, { default: client }, { initSocketServer }, { generateAccessToken }] = await Promise.all([
      import('../apps/api/src/app.js'), import('../apps/api/src/config/prisma.js'),
      import('../apps/api/src/socket/socketServer.js'), import('../apps/api/src/utils/token.js'),
    ]);
    prisma = client;
    const server = createServer(app);
    io = initSocketServer(server);
    const port = await bind(server);
    const origin = `http://${host}:${port}`;
    // No external target, no signup timing, no production providers.
    for (const size of [20, 50, 100]) {
      if (await measure({ size, prisma, origin, generateAccessToken, multiRoom, pacedHistory, pacedMedia })) process.exitCode = 1;
    }
  } finally {
    try {
      if (io) await io.close();
      if (prisma) await prisma.$disconnect();
      if (pgStarted) run(pgCtl, ['-D', data, '-m', 'fast', '-w', 'stop'], safePath);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  }
}

await main();
