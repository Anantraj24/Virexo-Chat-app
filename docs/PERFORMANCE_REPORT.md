# Local performance verification

Dec 30, 2026 IST. App base: `d4431ba8ff24b141f36b2790e0bf5e0308f84342`. The local harness was run on top of that commit with Node 24.24.0, one API process and fresh loopback PostgreSQL. Run it using the [benchmark guide](local-chat-benchmark.md).

| Connected clients | Socket deliveries | Delivery P50 / P95 / P99 (ms) | Reconnect + room rejoin P95 (ms) |
| ---: | ---: | ---: | ---: |
| 20 | 120 / 120 | 73.72 / 759.57 / 760.16 | 43.99 |
| 50 | 300 / 300 | 59.18 / 105.68 / 107.31 | 59.67 |
| 100 | 600 / 600 | 60.01 / 65.81 / 67.86 | 42.48 |

All 18 sends returned HTTP 201. Zero missing, duplicate or unexpected deliveries were observed, including after 2, 5 and 10 clients respectively rejoined. Duplicate observation ends with each scenario. All disposable migrations applied and the database shut down. A PostgreSQL client concurrency deprecation warning appeared; no request failed. The 20-client case displayed a roughly 760 ms tail; six serial sends per scenario are too few to attribute that tail or compare capacity.

This is a loopback text-delivery smoke check, not 100-user production capacity evidence. Sustained and concurrent sends, multiple active conversations, large histories, uploads, CPU, memory, database connections, Redis fanout and real-network performance were not measured.
