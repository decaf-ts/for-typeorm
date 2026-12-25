#!/usr/bin/env node
/* global process */
/**
 * Opt-in adapter benchmark runner (SAA-5402 / P1-9a).
 *
 * Compares decaf TypeORMRepository operations against direct PostgreSQL (pg)
 * calls for the TypeORM adapter: single CRUD, 100-row bulk CRUD, and filtered
 * aggregates / group-by. Requires a PostgreSQL connection via TYPEORM_BENCH_URI
 * (or POSTGRES_URI); skips cleanly when neither is configured.
 *
 * Commands (from the `for-typeorm` package root):
 *   node bench/run-adapter-bench.mjs --update   # snapshot baseline
 *   node bench/run-adapter-bench.mjs --check    # ratio-based regression gate
 *   node bench/run-adapter-bench.mjs            # measure + print only
 */
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
require("reflect-metadata");

const scriptDir = dirname(fileURLToPath(import.meta.url));
const packageRoot = resolve(scriptDir, "..");
const baselinePath = join(
  packageRoot,
  "tests",
  "fixtures",
  "bench",
  "typeorm-postgres-baseline.json"
);
const args = new Set(process.argv.slice(2));
const updateBaseline = args.has("--update");
const checkBaseline = args.has("--check");

const uri = process.env.TYPEORM_BENCH_URI || process.env.POSTGRES_URI;
if (!uri) {
  console.log(
    "typeorm benchmark skipped: set TYPEORM_BENCH_URI or POSTGRES_URI to a disposable PostgreSQL database"
  );
  process.exit(0);
}

const core = require("@decaf-ts/core");
const dv = require("@decaf-ts/decorator-validation");
const decoration = require("@decaf-ts/decoration");
const pkg = require("@decaf-ts/for-typeorm");
const { TypeORMAdapter, TypeORMFlavour } = pkg;
const { prop, uses } = decoration;
const { Model, model, required } = dv;
const { Condition, Repository } = core;
const { Pool } = require("pg");
const packageJson = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8")
);

Model.setBuilder(Model.fromModel);

const connection = new URL(uri);
const host = connection.hostname;
const port = Number(connection.port || 5432);
const username = decodeURIComponent(connection.username || "");
const password = decodeURIComponent(connection.password || "");
const database = connection.pathname.replace(/^\//, "") || "postgres";

const DATASET_ROWS = Number(process.env.TYPEORM_BENCH_ROWS || "10000");
const BULK_SIZE = Number(process.env.TYPEORM_BENCH_BULK || "100");
const tableName = `bench_items_typeorm_${process.pid}`;

function decorateProperty(clazz, name, designType, ...decorators) {
  Reflect.metadata("design:type", designType)(clazz.prototype, name);
  prop()(clazz.prototype, name);
  for (const decorator of decorators) decorator(clazz.prototype, name);
}

let BenchItem = class BenchItem extends Model {
  constructor(arg) {
    super(arg);
  }
};
BenchItem = model()(BenchItem);
uses(TypeORMFlavour)(BenchItem);
core.table(tableName)(BenchItem);
decorateProperty(BenchItem, "id", String, core.pk({ type: String, generated: false }));
decorateProperty(BenchItem, "name", String, core.column("bench_name"), required());
decorateProperty(BenchItem, "bucket", String, core.column("bench_bucket"), required());
decorateProperty(BenchItem, "counter", Number, core.column("bench_counter"), required());

function item(id, name, bucket, counter) {
  return new BenchItem({ id, name, bucket, counter });
}

const alias = `bench_${tableName}`;
const adapter = new TypeORMAdapter(
  {
    type: "postgres",
    host,
    port,
    username,
    password,
    database,
    synchronize: true,
    logging: false,
  },
  alias
);
await adapter.initialize();
const repo = Repository.forModel(BenchItem, adapter.alias);

const pool = new Pool({ host, port, user: username, password, database, max: 5 });
const T = `"${tableName}"`;
const ID = '"id"';
const NAME = '"bench_name"';
const BUCKET = '"bench_bucket"';
const COUNTER = '"bench_counter"';
const insertSql = `INSERT INTO ${T} (${ID}, ${NAME}, ${BUCKET}, ${COUNTER}) VALUES ($1, $2, $3, $4)`;

const direct = {
  async all(sql, params = []) {
    return (await pool.query(sql, params)).rows;
  },
  async get(sql, params = []) {
    return (await pool.query(sql, params)).rows[0];
  },
  async run(sql, params = []) {
    return pool.query(sql, params);
  },
  async writeMany(sql, rows) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const row of rows) await client.query(sql, row);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  },
};

function percentile(sorted, pct) {
  if (!sorted.length) return 0;
  const rank = Math.round((pct / 100) * (sorted.length - 1));
  return sorted[rank];
}

function round(value, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function summarize(samples, samplesCount, warmup, batch) {
  const sorted = [...samples].sort((a, b) => a - b);
  const totalMs = samples.reduce((sum, value) => sum + value, 0) * batch;
  const p50Ms = percentile(sorted, 50);
  const operations = samplesCount * batch;
  return {
    iterations: samplesCount,
    batch,
    operations,
    warmup,
    totalMs: round(totalMs, 3),
    msPerOp: round(p50Ms, 5),
    opsPerSec: p50Ms > 0 ? round(1000 / p50Ms, 1) : 0,
    p50Ms: round(p50Ms, 5),
    p95Ms: round(percentile(sorted, 95), 5),
    p99Ms: round(percentile(sorted, 99), 5),
    meanMs: round(totalMs / operations, 5),
    minMs: round(sorted[0] ?? 0, 5),
    maxMs: round(sorted[sorted.length - 1] ?? 0, 5),
  };
}

async function measureAsync(label, { samples, warmup, batch }, fn) {
  for (let index = 0; index < warmup; index += 1) {
    for (let inner = 0; inner < batch; inner += 1) {
      if ((await fn(index * batch + inner)) !== 1) {
        throw new Error(`${label}: self-check failed during warmup`);
      }
    }
  }
  const samplesOut = [];
  for (let index = 0; index < samples; index += 1) {
    const base = index * batch;
    const start = process.hrtime.bigint();
    let okCount = 0;
    for (let inner = 0; inner < batch; inner += 1) {
      okCount += (await fn(base + inner)) === 1 ? 1 : 0;
    }
    const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
    if (okCount !== batch) {
      throw new Error(`${label}: self-check failed during sample ${index}`);
    }
    samplesOut.push(elapsedMs / batch);
  }
  return summarize(samplesOut, samples, warmup, batch);
}

const selfChecks = {};

const datasetRows = Array.from({ length: DATASET_ROWS }, (_, index) => [
  `base-${index}`,
  `name-base-${index}`,
  `bucket${index % 10}`,
  index,
]);
await direct.writeMany(insertSql, datasetRows);
const baseCount = Number(
  (await direct.get(`SELECT COUNT(*) AS value FROM ${T}`)).value
);
selfChecks["seed.dataset"] = baseCount === DATASET_ROWS;

// CRUD roundtrip self-check.
await repo.create(item("roundtrip-0", "roundtrip", "bucket0", 7));
selfChecks["crud.read"] = (await repo.read("roundtrip-0")).counter === 7;
const roundtripUpdated = await repo.update(
  item("roundtrip-0", "roundtrip-updated", "bucket1", 9)
);
selfChecks["crud.update"] =
  roundtripUpdated.name === "roundtrip-updated" && roundtripUpdated.counter === 9;
await repo.delete("roundtrip-0");
const roundtripGone = await direct.get(
  `SELECT COUNT(*) AS value FROM ${T} WHERE ${ID} = $1`,
  ["roundtrip-0"]
);
selfChecks["crud.delete"] = Number(roundtripGone.value) === 0;

async function seedRows(prefix, count, counterOffset = 0) {
  const rows = Array.from({ length: count }, (_, index) => [
    `${prefix}-${index}`,
    `name-${prefix}-${index}`,
    `bucket${index % 10}`,
    counterOffset + index,
  ]);
  await direct.writeMany(insertSql, rows);
}

const readCount = 300;
const updateCount = 200;
const deleteCount = 220;
const bulkOps = 15;
await seedRows("read", readCount, 100000);
await seedRows("update", updateCount, 200000);
await seedRows("delete-decaf", deleteCount, 300000);
await seedRows("delete-direct", deleteCount, 400000);
await seedRows("bulk-read", BULK_SIZE, 500000);
await seedRows("bulk-update", BULK_SIZE, 600000);
await seedRows("bulk-delete-decaf", bulkOps * BULK_SIZE, 700000);
await seedRows("bulk-delete-direct", bulkOps * BULK_SIZE, 800000);

const idList = (prefix, count) =>
  Array.from({ length: count }, (_, index) => `${prefix}-${index}`);

let decafCreateIndex = 0;
let directCreateIndex = 0;
let decafDeleteIndex = 0;
let directDeleteIndex = 0;
let decafBulkCreateIndex = 0;
let directBulkCreateIndex = 0;
let decafBulkUpdateIndex = 0;
let directBulkUpdateIndex = 0;
let decafBulkDeleteIndex = 0;
let directBulkDeleteIndex = 0;

const crudWorkloads = {
  "crud.create": {
    config: { samples: 100, warmup: 10, batch: 10 },
    decaf: async () => {
      const index = decafCreateIndex++;
      const model = item(`decaf-create-${index}`, `name-${index}`, "bucket0", index);
      const created = await repo.create(model);
      return created.id === model.id ? 1 : 0;
    },
    direct: async () => {
      const index = directCreateIndex++;
      const result = await direct.run(insertSql, [
        `direct-create-${index}`,
        `name-${index}`,
        "bucket0",
        index,
      ]);
      return result.rowCount === 1 ? 1 : 0;
    },
  },
  "crud.read": {
    config: { samples: 100, warmup: 10, batch: 10 },
    decaf: async (index) => {
      const slot = index % readCount;
      const model = await repo.read(`read-${slot}`);
      return model && model.counter === 100000 + slot ? 1 : 0;
    },
    direct: async (index) => {
      const slot = index % readCount;
      const row = await direct.get(`SELECT * FROM ${T} WHERE ${ID} = $1`, [
        `read-${slot}`,
      ]);
      return row && Number(row.bench_counter) === 100000 + slot ? 1 : 0;
    },
  },
  "crud.update": {
    config: { samples: 100, warmup: 10, batch: 10 },
    decaf: async (index) => {
      const slot = index % updateCount;
      const counter = 210000 + slot + (index >= updateCount ? 1000 : 0);
      const updated = await repo.update(
        item(`update-${slot}`, `updated-${slot}`, "bucket2", counter)
      );
      return updated.counter === counter ? 1 : 0;
    },
    direct: async (index) => {
      const slot = index % updateCount;
      const counter = 210000 + slot + (index >= updateCount ? 1000 : 0);
      const result = await direct.run(
        `UPDATE ${T} SET ${NAME} = $1, ${BUCKET} = $2, ${COUNTER} = $3 WHERE ${ID} = $4`,
        [`updated-${slot}`, "bucket2", counter, `update-${slot}`]
      );
      return result.rowCount === 1 ? 1 : 0;
    },
  },
  "crud.delete": {
    config: { samples: 100, warmup: 10, batch: 1 },
    decaf: async () => {
      const id = `delete-decaf-${decafDeleteIndex++}`;
      const deleted = await repo.delete(id);
      return deleted && deleted.id === id ? 1 : 0;
    },
    direct: async () => {
      const id = `delete-direct-${directDeleteIndex++}`;
      const result = await direct.run(`DELETE FROM ${T} WHERE ${ID} = $1`, [id]);
      return result.rowCount === 1 ? 1 : 0;
    },
  },
  "bulk.createAll.100": {
    config: { samples: 15, warmup: 2, batch: 1 },
    decaf: async () => {
      const base = decafBulkCreateIndex * BULK_SIZE;
      decafBulkCreateIndex += 1;
      const models = Array.from({ length: BULK_SIZE }, (_, offset) => {
        const index = base + offset;
        return item(
          `decaf-bulk-create-${index}`,
          `bulk-${index}`,
          `bucket${index % 10}`,
          index
        );
      });
      const created = await repo.createAll(models);
      return created.length === BULK_SIZE ? 1 : 0;
    },
    direct: async () => {
      const base = directBulkCreateIndex * BULK_SIZE;
      directBulkCreateIndex += 1;
      const rows = Array.from({ length: BULK_SIZE }, (_, offset) => {
        const index = base + offset;
        return [
          `direct-bulk-create-${index}`,
          `bulk-${index}`,
          `bucket${index % 10}`,
          index,
        ];
      });
      await direct.writeMany(insertSql, rows);
      return 1;
    },
  },
  "bulk.readAll.100": {
    config: { samples: 30, warmup: 3, batch: 1 },
    decaf: async () => {
      const models = await repo.readAll(idList("bulk-read", BULK_SIZE));
      return models.length === BULK_SIZE ? 1 : 0;
    },
    direct: async () => {
      const placeholders = idList("bulk-read", BULK_SIZE)
        .map((_, index) => `$${index + 1}`)
        .join(", ");
      const rows = await direct.all(
        `SELECT * FROM ${T} WHERE ${ID} IN (${placeholders})`,
        idList("bulk-read", BULK_SIZE)
      );
      return rows.length === BULK_SIZE ? 1 : 0;
    },
  },
  "bulk.updateAll.100": {
    config: { samples: 15, warmup: 2, batch: 1 },
    decaf: async () => {
      const round = decafBulkUpdateIndex++;
      const models = idList("bulk-update", BULK_SIZE).map((id, offset) =>
        item(id, `bulk-updated-${round}-${offset}`, "bucket3", 620000 + offset)
      );
      const updated = await repo.updateAll(models);
      return updated.length === BULK_SIZE ? 1 : 0;
    },
    direct: async () => {
      const round = directBulkUpdateIndex++;
      const params = Array.from({ length: BULK_SIZE }, (_, offset) => [
        `bulk-updated-${round}-${offset}`,
        "bucket3",
        620000 + offset,
        `bulk-update-${offset}`,
      ]);
      await direct.writeMany(
        `UPDATE ${T} SET ${NAME} = $1, ${BUCKET} = $2, ${COUNTER} = $3 WHERE ${ID} = $4`,
        params
      );
      return 1;
    },
  },
  "bulk.deleteAll.100": {
    config: { samples: 12, warmup: 1, batch: 1 },
    decaf: async () => {
      const base = decafBulkDeleteIndex * BULK_SIZE;
      decafBulkDeleteIndex += 1;
      const ids = Array.from(
        { length: BULK_SIZE },
        (_, offset) => `bulk-delete-decaf-${base + offset}`
      );
      const deleted = await repo.deleteAll(ids);
      return deleted.length === BULK_SIZE ? 1 : 0;
    },
    direct: async () => {
      const base = directBulkDeleteIndex * BULK_SIZE;
      directBulkDeleteIndex += 1;
      const ids = Array.from(
        { length: BULK_SIZE },
        (_, offset) => `bulk-delete-direct-${base + offset}`
      );
      const placeholders = ids.map((_, index) => `$${index + 1}`).join(", ");
      const result = await direct.run(
        `DELETE FROM ${T} WHERE ${ID} IN (${placeholders})`,
        ids
      );
      return result.rowCount === BULK_SIZE ? 1 : 0;
    },
  },
};

const measured = {};
for (const [id, workload] of Object.entries(crudWorkloads)) {
  const decafStats = await measureAsync(`${id} decaf`, workload.config, workload.decaf);
  const directStats = await measureAsync(`${id} direct`, workload.config, workload.direct);
  measured[id] = {
    decaf: decafStats,
    direct: directStats,
    ratio: round(decafStats.p50Ms / directStats.p50Ms, 3),
  };
}

const THRESHOLD = Math.floor(DATASET_ROWS / 2);
const expectedCountQuery = `SELECT COUNT(*) AS value FROM ${T} WHERE ${COUNTER} > $1`;
const expectedSumQuery = `SELECT SUM(${COUNTER}) AS value FROM ${T} WHERE ${COUNTER} > $1`;
const expectedAvgQuery = `SELECT AVG(${COUNTER}) AS value FROM ${T} WHERE ${COUNTER} > $1`;
const expectedCount = Number((await direct.get(expectedCountQuery, [THRESHOLD])).value);
const expectedSum = Number((await direct.get(expectedSumQuery, [THRESHOLD])).value);
const expectedAvg = Number((await direct.get(expectedAvgQuery, [THRESHOLD])).value);
const expectedBuckets = (
  await direct.all(`SELECT ${BUCKET} AS bucket FROM ${T} GROUP BY ${BUCKET}`)
).length;
selfChecks["aggregate.dataset"] =
  expectedCount > 0 && expectedSum > 0 && expectedAvg > 0;

const aggregateWorkloads = {
  "aggregate.count.filtered": {
    config: { samples: 60, warmup: 6, batch: 5 },
    decaf: async () => {
      const value = await repo
        .count()
        .where(Condition.attr("counter").gt(THRESHOLD))
        .execute();
      return Number(value) === expectedCount ? 1 : 0;
    },
    direct: async () => {
      const row = await direct.get(expectedCountQuery, [THRESHOLD]);
      return Number(row.value) === expectedCount ? 1 : 0;
    },
  },
  "aggregate.sum.filtered": {
    config: { samples: 60, warmup: 6, batch: 5 },
    decaf: async () => {
      const value = await repo
        .sum("counter")
        .where(Condition.attr("counter").gt(THRESHOLD))
        .execute();
      return Number(value) === expectedSum ? 1 : 0;
    },
    direct: async () => {
      const row = await direct.get(expectedSumQuery, [THRESHOLD]);
      return Number(row.value) === expectedSum ? 1 : 0;
    },
  },
  "aggregate.avg.filtered": {
    config: { samples: 60, warmup: 6, batch: 5 },
    decaf: async () => {
      const value = await repo
        .avg("counter")
        .where(Condition.attr("counter").gt(THRESHOLD))
        .execute();
      return Math.abs(Number(value) - expectedAvg) < 1e-6 ? 1 : 0;
    },
    direct: async () => {
      const row = await direct.get(expectedAvgQuery, [THRESHOLD]);
      return Math.abs(Number(row.value) - expectedAvg) < 1e-6 ? 1 : 0;
    },
  },
  "aggregate.groupBy": {
    config: { samples: 60, warmup: 6, batch: 5 },
    decaf: async () => {
      const grouped = await repo.select().groupBy("bucket").execute();
      return Object.keys(grouped).length === expectedBuckets ? 1 : 0;
    },
    direct: async () => {
      const rows = await direct.all(
        `SELECT ${BUCKET} AS bucket, COUNT(*) AS count FROM ${T} GROUP BY ${BUCKET}`
      );
      return rows.length === expectedBuckets ? 1 : 0;
    },
  },
};

for (const [id, workload] of Object.entries(aggregateWorkloads)) {
  const decafStats = await measureAsync(`${id} decaf`, workload.config, workload.decaf);
  const directStats = await measureAsync(`${id} direct`, workload.config, workload.direct);
  measured[id] = {
    decaf: decafStats,
    direct: directStats,
    ratio: round(decafStats.p50Ms / directStats.p50Ms, 3),
  };
}

selfChecks["bulk.createAll"] = true;
selfChecks["bulk.readAll"] = true;
selfChecks["bulk.updateAll"] = true;
selfChecks["bulk.deleteAll"] = true;
selfChecks["aggregate.count.filtered"] = true;
selfChecks["aggregate.sum.filtered"] = true;
selfChecks["aggregate.avg.filtered"] = true;
selfChecks["aggregate.groupBy"] = true;

await pool.query(`DROP TABLE IF EXISTS ${T}`).catch(() => {});
await adapter.shutdown().catch(() => {});
await pool.end();

const payload = {
  schemaVersion: "adapter-bench@1",
  issue: "SAA-5402",
  module: packageJson.name,
  version: packageJson.version,
  adapter: "typeorm",
  dialect: "postgres",
  datasetRows: DATASET_ROWS,
  bulkSize: BULK_SIZE,
  environment: {
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model ?? "unknown",
    generatedAt: new Date().toISOString(),
  },
  reproduction:
    "npm run build && TYPEORM_BENCH_URI=postgres://... node bench/run-adapter-bench.mjs --update",
  methodology:
    "Built CJS artifacts. PostgreSQL through the TypeORM adapter vs direct pg queries on the same uniquely named table. Batched samples via process.hrtime.bigint() after warmup; every operation validates its result. Ratio-based and opt-in only; no CI gate by default.",
  budgets: {
    latencyRegressionRatio: 2.5,
    targetMemoryCrudOverheadRatio: 2.0,
    targetRemoteCrudOverheadRatio: 1.15,
  },
  selfChecks,
  workloads: measured,
};

if (updateBaseline) {
  mkdirSync(dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`updated baseline ${baselinePath}`);
}

if (checkBaseline) {
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const failures = [];
  for (const [id, current] of Object.entries(payload.workloads)) {
    const reference = baseline.workloads?.[id];
    if (!reference) {
      failures.push(`${id}: missing from baseline (run bench:adapter:update)`);
      continue;
    }
    for (const variant of ["decaf", "direct"]) {
      const currentP50 = current[variant].p50Ms;
      const referenceP50 = reference[variant]?.p50Ms;
      if (!referenceP50 || currentP50 <= 0) continue;
      const ratio = currentP50 / referenceP50;
      const limit = baseline.budgets?.latencyRegressionRatio ?? 2.5;
      if (ratio > limit) {
        failures.push(
          `${id}.${variant}: p50 ${currentP50}ms is ${ratio.toFixed(2)}x baseline ${referenceP50}ms (limit ${limit}x)`
        );
      }
    }
  }
  for (const id of Object.keys(baseline.workloads || {})) {
    if (!payload.workloads[id]) {
      failures.push(`${id}: present in baseline but missing from current run`);
    }
  }
  for (const [check, ok] of Object.entries(payload.selfChecks)) {
    if (!ok) failures.push(`self-check failed: ${check}`);
  }
  if (failures.length) {
    console.error("typeorm adapter benchmark regression check failed:");
    for (const failure of failures) console.error(` - ${failure}`);
    process.exit(1);
  }
  console.log(
    `typeorm adapter benchmark check passed (${Object.keys(payload.workloads).length} workloads)`
  );
}

console.log(
  JSON.stringify(
    {
      schemaVersion: payload.schemaVersion,
      module: payload.module,
      dialect: payload.dialect,
      datasetRows: payload.datasetRows,
      selfChecks: payload.selfChecks,
      workloads: Object.fromEntries(
        Object.entries(payload.workloads).map(([id, value]) => [
          id,
          {
            decafOpsPerSec: value.decaf.opsPerSec,
            directOpsPerSec: value.direct.opsPerSec,
            decafP50Ms: value.decaf.p50Ms,
            directP50Ms: value.direct.p50Ms,
            overheadRatio: value.ratio,
          },
        ])
      ),
    },
    null,
    2
  )
);
