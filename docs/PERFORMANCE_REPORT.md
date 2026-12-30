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
