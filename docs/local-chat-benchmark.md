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

## Paced multi-room and history workload

Run the additional bounded mode on a clean checkout:

```sh
node scripts/benchmark-local-chat.mjs /absolute/path/to/postgres/bin --paced-history
```

For each 20/50/100-device case, five groups are seeded with 500 old messages each. Then 24 waves of ten distinct rotating senders are paced at least 750 ms apart (slower when a wave needs more time). Every fourth wave exercises two real 50-message cursor pages in all five rooms while writes are in flight; both pages must contain the intended room only and no overlapping message IDs. After waves 8, 16 and 24, a burst of roughly one fifth of clients disconnects and rejoins, and a final five-write wave checks delivery after the last reconnect. The script validates every accepted write's persisted ID and each expected recipient delivery. Any missing/duplicate/unexpected delivery, cross-room ID, API error or persistence mismatch fails the run.

This mode also reports history latency, writes and deliveries per workload second, and the maximum observed client-backend database connection count and shared Node RSS from 25 samples during each case. These are sampled observations, not absolute peaks. Timing includes history reads, pacing, reconnect pauses, and a final duplicate-observation window. It is a short paced workload, not hours-long sustained capacity evidence. No messages are deliberately issued while clients are disconnected in this mode; offline recovery is a separate integration test. Media upload concurrency, external provider traffic, standalone server CPU/memory, Redis clustering, internet latency, production quotas and actual device rendering still require their own verification.

### Concurrent private image uploads
Run the same isolated benchmark with `--paced-media` to add 10 concurrent synthetic 256×256 RGB PNG uploads while regular messages are being sent. Each case verifies published private attachments, a byte-identical authorized peer read and a denied outsider read. A fresh disposable PostgreSQL database is used, with local media enabled only in this mode and providers disabled. The option cannot target public services.

```sh
node scripts/benchmark-local-chat.mjs /absolute/path/to/postgres/bin --paced-media
```
