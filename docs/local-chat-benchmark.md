# Local chat delivery benchmark

Run from the repository root after installing the locked npm dependencies. Use an installed PostgreSQL bin directory with `initdb` and `pg_ctl`, as a non-root user:

```sh
node scripts/benchmark-local-chat.mjs /absolute/path/to/postgres/bin
```

The script creates a new temporary PostgreSQL cluster with generated credentials, applies the repository migrations, and runs the actual API and Socket.IO server on newly assigned loopback ports. It intentionally accepts no web, database, or remote benchmark URL. Services and fixture data are cleaned up at normal process exit. Use a clean checkout without local environment files.

Each of the 20, 50, and 100 connected-user scenarios has its own synthetic group. Distinct authenticated fixture users send five text messages sequentially through the normal REST API. The last 10% of the clients then disconnect and rejoin the same room; a sixth message verifies recovery for all clients. Each scenario reports nearest-rank P50, P95 and P99 in milliseconds, initial connection plus room join, post-disconnect connection plus room rejoin, and the number of missing, duplicate and unexpected deliveries and request/socket errors. Delivery is measured from REST request initiation to Socket.IO receipt in the same Node process. The sending client’s own echo is included. The script exits nonzero if a delivery is missing, duplicated or unexpected, or a counted API/socket error occurs.

This is a six-message per scenario smoke benchmark, not a capacity test, a sustained or parallel send workload, a browser render measurement, or an internet latency estimate. It does not measure replay of messages sent while disconnected, Redis/multi-node fan-out, mobile or external service latency, or browser rendering. Duplicate observation is bounded by the end of the case.
