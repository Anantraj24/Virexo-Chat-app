# Local performance verification

Dec 30, 2026 IST. App base: `d4431ba8ff24b141f36b2790e0bf5e0308f84342`. The local harness was run on top of that commit with Node 24.24.0, one API process and fresh loopback PostgreSQL. Run it using the [benchmark guide](local-chat-benchmark.md).

| Connected clients | Socket deliveries | Delivery P50 / P95 / P99 (ms) | Reconnect + room rejoin P95 (ms) |
| ---: | ---: | ---: | ---: |
| 20 | 120 / 120 | 73.72 / 759.57 / 760.16 | 43.99 |
| 50 | 300 / 300 | 59.18 / 105.68 / 107.31 | 59.67 |
| 100 | 600 / 600 | 60.01 / 65.81 / 67.86 | 42.48 |

All 18 sends returned HTTP 201. Zero missing, duplicate or unexpected deliveries were observed, including after 2, 5 and 10 clients respectively rejoined. Duplicate observation ends with each scenario. All disposable migrations applied and the database shut down. A PostgreSQL client concurrency deprecation warning appeared; no request failed. The 20-client case displayed a roughly 760 ms tail; six serial sends per scenario are too few to attribute that tail or compare capacity.

This is a loopback text-delivery smoke check, not 100-user production capacity evidence. Sustained and concurrent sends, multiple active conversations, large histories, uploads, CPU, memory, database connections, Redis fanout and real-network performance were not measured.

## Concurrent five-room smoke run

Dec 30, 2026 IST. App base `3119271c4aa02381f57e00b296392bc8192b2f86`; Node 24.24.0 on x86_64, one Node process plus fresh loopback PostgreSQL on the development machine. Each scenario issued 25 text writes, in two waves of ten concurrent requests and one wave of five after five clients rejoined.

| Connected clients | Delivered / expected | Delivery P50 / P95 / P99 (ms) | Rejoin P95 (ms) | Workload wall time (ms) | Node CPU time (ms) | Node RSS start → end (MiB) |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 20 | 100 / 100 | 118.70 / 315.22 / 317.37 | 18.23 | 1035 | 846 | 219.5 → 225.7 |
| 50 | 250 / 250 | 91.00 / 135.26 / 137.05 | 15.76 | 834 | 444 | 245.6 → 250.6 |
| 100 | 500 / 500 | 72.25 / 110.36 / 110.92 | 15.59 | 769 | 350 | 256.8 → 259.2 |

All 75 writes returned HTTP 201 and matched stored PostgreSQL rows. Across the three scenarios, no recipient missed a delivery after rejoin and no duplicate, wrong-ID or cross-room deliveries were observed. The harness uses only synthetic text data and stopped the disposable database. A PostgreSQL driver deprecation warning appeared, as in the earlier smoke run.

The workload wall time includes a 250 ms reconnect delay and a separate 250 ms duplicate observation window. CPU and RSS measure the shared API/client Node process, not PostgreSQL or a standalone API process; RSS is not peak memory. These are short runs executed in ascending order, so warm-up and caching may influence the results. They do not establish sustained throughput, production capacity, media upload concurrency, database pooling limits, or internet latency.

### Production-rate-limit correction
Before this change ordinary authenticated sends shared the 10-per-15-minute production authentication IP quota. Message sends now use 60/minute per authenticated account, media uploads 10/15 minutes/account, community writes including poll creation/close 10/15 minutes/account, and votes 30/minute/account. The existing 300 API requests/5 minutes/IP global limit remains, including polling, and the authentication limit remains unchanged. The targeted suite demonstrates separate account and action buckets, not production throughput. Shared NAT and staging limits require a measured staging workload before claiming 100-user readiness.

## Bounded paced workload with seeded histories (local candidate, Dec 30)

The new `--paced-history` mode was exercised in a disposable loopback PostgreSQL/API/Socket.IO checkout with local candidate base `f7a7cfdde9bfdbbde22648827f63acbe5e63682d` (direct-contact block and delayed wake/typing privacy changes). This is pre-integration code, not a claim that the production service was tested. Node 24.24.0, 5 disjoint rooms, 2,500 seeded messages per case, 245 accepted writes per case, 60 validated history pages, paced waves and three reconnect bursts. The process exited 0.

| Connected sockets | Deliveries | Delivery p50/p95/p99 (ms) | History p95 (ms) | Rejoin p95 (ms) | Writes/s | Deliveries/s | Workload (s) | Shared Node CPU (ms) | Max sampled RSS (MiB) | Max sampled DB client connections |
|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 20 | 980 | 155.34 / 384.31 / 454.60 | 321.82 | 67.05 | 13.31 | 53.22 | 18.413 | 7,635 | 359.4 | 10 |
| 50 | 2,450 | 250.88 / 1127.44 / 1316.76 | 976.25 | 79.38 | 11.77 | 117.73 | 20.811 | 15,095 | 438.9 | 10 |
| 100 | 4,900 | 254.95 / 697.66 / 1070.11 | 1005.45 | 188.57 | 12.78 | 255.66 | 19.166 | 11,471 | 496.6 | 10 |

Total: 735 accepted writes and 8,330 expected/observed deliveries, zero missing/duplicates/unexpected/wrong delivery IDs, zero persistence mismatches or errors. All 105 reconnect/rejoin operations returned success; no missing recipients on the final write waves. History p95 and p99 rise under concurrent work; a single run per size, shared-process CPU/RSS, fixed local database connection pool and nonmonotonic latencies are not conclusive scaling measures. Sampled values are not peaks. Re-run the mode on the final integrated source; longer soak tests, concurrent media uploads, offline replay under load, physical clients and production/staging behavior remain unverified.

## Paced history and concurrent private media — local verification (Dec 30)

The optional `--paced-media` mode was exercised on the future closure API/web fixture b5a58a249fdff5e116edc7b24276f8a110551edd, with production providers disabled, account closure default off, isolated loopback PostgreSQL and local private media enabled only for this test. Node 24.24.0; five rooms, 2,500 seeded history rows each case, 24 paced waves, three reconnect bursts and 10 concurrent generated PNG uploads alongside ordinary writes. Each attachment is published, read byte-for-byte by an authorized peer with no-store caching, and rejected with HTTP 404 for a different-room user. The process exited 0.

| Connected | Accepted writes | Deliveries | Delivery p50/p95/p99 (ms) | History p95 (ms) | Rejoin p95 (ms) | Upload p95 (ms) | Authorized download p95 (ms) | Writes/s | Deliveries/s | Workload (s) | CPU (ms) | RSS max sampled (MiB) | DB connections max observed |
|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 20 | 255 | 1020 | 98.43 / 272.16 / 388.58 | 350.64 | 43.89 | 365.62 | 88.17 | 13.85 | 55.39 | 18.416 | 5352 | 359.5 | 10 |
| 50 | 255 | 2550 | 86.93 / 198.36 / 281.76 | 207.11 | 49.65 | 253.3 | 86.07 | 13.91 | 139.14 | 18.326 | 4477 | 458.4 | 10 |
| 100 | 255 | 5100 | 85.84 / 252.15 / 316.81 | 318.2 | 77.66 | 398.37 | 87.67 | 13.88 | 277.62 | 18.371 | 4626 | 495.9 | 10 |

Total: 765 accepted writes, 8,670 expected/observed deliveries exactly once, zero missing/duplicate/unexpected/wrong IDs/errors/persistence mismatches. 30 published private PNG uploads of 196,957 bytes each, 30 byte-identical authorized reads, 30 denied outsider reads, 180 validated history pages and all 105 reconnect/rejoin operations succeeded. No missing recipients in final waves. These are short synthetic loopback runs with one case per size, not a production capacity or latency guarantee. RSS and connection counts are sampled, not actual peaks. Real provider media, Internet/device latency, longer soak and physical client workloads remain unverified.

## Repeat workload on final incoming-call source fixture
Repeated `--paced-media` after native incoming-call source and additive migration, with optional live providers and call wakes disabled, disposable loopback PostgreSQL and local private media only. The command exited 0. Fixture source is the same functional code as the verified feature baseline (the final QA changes are tests/docs/benchmark and responsive Settings tabs only). 765 accepted writes, 8,670 expected and observed deliveries, 30 generated private images with byte-identical authorized reads and outsider denials; 180 history pages, 105 reconnect/rejoins, zero missing/duplicate/unexpected/wrong IDs, persistence mismatches or request errors.

| Clients | Deliveries | Delivery p50/p95/p99 (ms) | Upload/read p95 (ms) | History p95 (ms) | Rejoin p95 (ms) | Writes/s / deliveries/s | Max sampled RSS (MiB) | Max observed DB connections | Shared Node CPU (ms) |
|---:|---:|---|---|---:|---:|---|---:|---:|---:|
| 20 | 1,020 | 106.64 / 278.56 / 404.23 | 431.14 / 93.98 | 340.91 | 56.03 | 13.82 / 55.28 | 365.2 | 10 | 5831 |
| 50 | 2,550 | 80.10 / 168.21 / 268.80 | 353.20 / 69.33 | 286.67 | 48.11 | 13.92 / 139.16 | 463.7 | 10 | 4117 |
| 100 | 5,100 | 80.60 / 174.69 / 239.82 | 293.76 / 72.98 | 230.31 | 101.10 | 13.90 / 278.09 | 533.4 | 10 | 4217 |

These are short local, shared-process measurements, not sustained production capacity or provider performance. Earlier measurements are separate trials and should not be averaged as if equivalent. No public endpoint was load-tested.
