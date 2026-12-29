# Local chat delivery benchmark

Run from the repository root after installing the locked npm dependencies. Use an installed PostgreSQL bin directory with `initdb` and `pg_ctl`, as a non-root user:

```sh
node scripts/benchmark-local-chat.mjs /absolute/path/to/postgres/bin
node scripts/benchmark-local-chat.mjs /absolute/path/to/postgres/bin --multi-room
```

The script creates a new temporary PostgreSQL cluster with generated credentials, applies the repository migrations, and runs the actual API and Socket.IO server on newly assigned loopback ports. It intentionally accepts no web, database, or remote benchmark URL. Services and fixture data are cleaned up at normal process exit. Use a clean checkout without local environment files.

Both modes use 20, 50, and 100 synthetic connected clients. The default is a serial smoke run: six messages in one group, with the final send after the last tenth of clients rejoin. `--multi-room` uses five disjoint groups, two waves of ten simultaneous writes (two distinct senders per room), then disconnects and rejoins one client per room before a five-write wave.

Socket recipients must be members of the correct room. Each message must arrive exactly once, with its expected stored ID, and all accepted sends must match the rows in PostgreSQL. The script exits nonzero for missing, duplicate, cross-room or mismatched deliveries, rejected requests or persistence mismatches. Delivery latency is measured from REST request initiation to Socket.IO receipt and includes the sender’s echo. The duplicate observation window is bounded by the end of the case.

The workload duration includes reconnect and the observation interval. CPU time and RSS are measurements of the shared Node process hosting the API and all synthetic clients, not PostgreSQL or standalone API resource usage. RSS values are snapshots, not peaks. Neither mode measures sustained throughput, replay of messages sent while disconnected, large histories, media uploads, Redis/multi-node fan-out, browser rendering or internet latency. Do not interpret this as deployed capacity evidence.
