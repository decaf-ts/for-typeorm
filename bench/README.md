# Adapter benchmarks (`for-typeorm`)

Opt-in benchmark harness for the TypeORM adapter, SAA-5402 / plan P1-9a.
Compares decaf `TypeORMRepository` operations against direct PostgreSQL (`pg`)
calls on the same uniquely named table: single CRUD, 100-row bulk CRUD, and
filtered aggregates / group-by. Scripts, fixtures, and documentation only —
no runtime or default test-run changes.

## Commands

Run from this package root after building (`npm run build`), with PostgreSQL
available:

```sh
TYPEORM_BENCH_URI=postgres://user:pass@host:5432/db npm run bench:adapter
TYPEORM_BENCH_URI=postgres://... npm run bench:adapter:check
TYPEORM_BENCH_URI=postgres://... npm run bench:adapter:update
```

`POSTGRES_URI` is accepted as a fallback env var. The runner creates a
uniquely named table (`bench_items_typeorm_<pid>`) through TypeORM
`synchronize`, measures against a direct `pg` pool, and drops the table at
exit. Without a URI configured the script prints a skip message and exits 0 —
it never touches the network by default. Optional tuning:
`TYPEORM_BENCH_ROWS` (default 10000) and `TYPEORM_BENCH_BULK` (default 100).
The benchmark is never part of `test`, `test:all`, or CI.

## Files

- `bench/run-adapter-bench.mjs` — benchmark harness (model with
  `@uses(TypeORMFlavour)`, decaf vs direct `pg` workloads, self-checks,
  snapshot/check logic).

The committed baseline `tests/fixtures/bench/typeorm-postgres-baseline.json`
is generated on the first `--update` run with a PostgreSQL service (it is not
committed when no PostgreSQL is reachable, so no fabricated metrics are
recorded).

## What is measured

Same workload matrix as the other adapters: `crud.create/read/update/delete`,
`bulk.createAll/readAll/updateAll/deleteAll.100`,
`aggregate.count/sum/avg.filtered`, and `aggregate.groupBy`, each reporting
`decaf`, `direct`, p50/p95/p99, ops/sec, and the decaf/direct `ratio`. Every
timed operation validates its result; a mismatch aborts the run.

## Thresholds and budgets

- `latencyRegressionRatio: 2.5` per variant vs the snapshot baseline.
- `targetMemoryCrudOverheadRatio: 2.0` / `targetRemoteCrudOverheadRatio: 1.15`
  recorded plan targets (evidence only; `--check` gates regressions).
- Baselines are machine-dependent; `--check` is opt-in and intended for the
  same machine/runner as the snapshot.

## Plan P1-5b / P1-2 / P1-3 / P2-6 consumption

P1-5b (`SAA-5411`, TypeORM + Drizzle batched `updateAll`) uses
`bulk.updateAll.100` before/after; P1-2/P1-3/P2-6 use the single CRUD and
aggregate workloads.
