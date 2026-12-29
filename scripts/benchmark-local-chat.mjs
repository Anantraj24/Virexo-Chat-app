import { Buffer } from 'node:buffer';
import console from 'node:console';
import process from 'node:process';
import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { randomBytes, randomUUID } from 'node:crypto';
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

async function measure({ size, prisma, origin, generateAccessToken, multiRoom }) {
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

  const send = async (index, phase) => {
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
      });
      responseStatuses[status] = (responseStatuses[status] ?? 0) + 1;
      if (status === 201 && result.data?.message?.id) tracked.id = result.data.message.id;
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
    if (multiRoom) {
      for (let wave = 0; wave < 2; wave++) {
        // Two writers per room, sharing neither an account nor a client message key.
        await Promise.all(Array.from({ length: roomCount * 2 }, (_, index) => send(index, wave)));
      }
    } else {
      for (let i = 0; i < 5; i += 1) await send(i, 0);
    }
    const rejoinCount = multiRoom ? roomCount : Math.max(2, size / 10);
    const rejoining = clients.map((client, index) => ({ client, index })).slice(-rejoinCount);
    rejoining.forEach(({ client }) => client.disconnect());
    await wait(250);
    const reconnect = await Promise.all(rejoining.map(({ client, index }) => connect(client, rooms[index % roomCount].id)));
    const final = multiRoom
      ? await Promise.all(Array.from({ length: roomCount }, (_, index) => send(index, 2)))
      : [await send(5, 1)];
    await wait(250); // bounded duplicate observation window
    const workloadMs = performance.now() - workloadStart;
    const cpu = process.cpuUsage(cpuStart);

    const deliveries = [...outgoing.values()].flatMap(({ receipts }) => [...receipts.values()]);
    const expectedDeliveries = [...outgoing.values()].reduce((count, row) => count + row.expected, 0);
    const persisted = await prisma.message.findMany({
      where: { conversationId: { in: rooms.map(({ id }) => id) } },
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
      reconnectAndRejoinMs: stats(reconnect),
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
  const multiRoom = mode === '--multi-room';
  if (!postgresBin || !isAbsolute(postgresBin) || extra !== undefined || (mode !== undefined && !multiRoom)) {
    throw new Error('Usage: node scripts/benchmark-local-chat.mjs /absolute/path/to/postgres/bin [--multi-room]');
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
      if (await measure({ size, prisma, origin, generateAccessToken, multiRoom })) process.exitCode = 1;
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
