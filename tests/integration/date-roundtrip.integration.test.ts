/**
 * Real Postgres integration for decaf `@date` -> TypeORM column mapping.
 *
 * Proves end-to-end (SAA-4041):
 * - `@date()` alone persists a timestamp column (no `@column` required);
 * - `@date() + @column()` still yields exactly one column;
 * - a date-only `@date(format)` persists a SQL `date` column;
 * - the decaf format accessor is honoured across create -> read (instant is
 *   preserved for the timestamp family; the local calendar date is preserved
 *   for the date-only family);
 * - `createdAt`/`updatedAt` populate on insert and `updatedAt` advances on
 *   update. Both are produced by the `DBKeys.TIMESTAMP` chapter, whose format
 *   carries time tokens, so they must stay timestamp columns.
 *
 * Requires a reachable Postgres. Configure with TYPEORM_HOST / TYPEORM_PORT /
 * TYPEORM_ADMIN_USER / TYPEORM_ADMIN_PASSWORD / TYPEORM_ADMIN_DATABASE. The
 * suite fails (never skips) when the database is unreachable: a silent skip is
 * exactly the defect this issue removes.
 */
import { it } from "@decaf-ts/for-testing";
import type { DataSourceOptions } from "typeorm";
import { TypeORMAdapter, TypeORMFlavour } from "../../src";
import {
  column,
  createdAt,
  pk,
  Repository,
  table,
  updatedAt,
} from "@decaf-ts/core";
import { uses } from "@decaf-ts/decoration";
import { date, formatDate, Model, model, ModelArg } from "@decaf-ts/decorator-validation";
import { ConflictError, NotFoundError } from "@decaf-ts/db-decorators";

jest.setTimeout(60000);

const DEFAULT_FORMAT = "dd-MM-yyyy HH:mm:ss:S";
const DATE_ONLY_FORMAT = "yyyy-MM-dd";

const dbType = process.env.IT_DB_TYPE || "postgres";
const dbHost = process.env.TYPEORM_HOST || "localhost";
const dbPort = Number(process.env.TYPEORM_PORT || "5432");
const dbName = `date_roundtrip_${Date.now().toString(36)}`;

const adminConfig = {
  type: dbType,
  host: dbHost,
  port: dbPort,
  username: process.env.TYPEORM_ADMIN_USER || "alfred",
  password: process.env.TYPEORM_ADMIN_PASSWORD || "password",
  database: process.env.TYPEORM_ADMIN_DATABASE || "alfred",
} as DataSourceOptions;

@uses(TypeORMFlavour)
@table("date_roundtrip_timestamp")
@model()
class DateRoundTripModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  /* @date alone: must persist a timestamp column, no @column required. */
  @date(DEFAULT_FORMAT)
  occurredAt!: Date;

  /* @date + @column: must merge into exactly one timestamp column. */
  @date(DEFAULT_FORMAT)
  @column()
  recordedAt!: Date;

  @column("created_on")
  @createdAt()
  createdAt!: Date;

  @column("updated_on")
  @updatedAt()
  updatedAt!: Date;

  constructor(arg?: ModelArg<DateRoundTripModel>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("date_roundtrip_dateonly")
@model()
class DateOnlyRoundTripModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date(DATE_ONLY_FORMAT)
  day!: Date;

  constructor(arg?: ModelArg<DateOnlyRoundTripModel>) {
    super(arg);
  }
}

type CatalogColumn = {
  column_name: string;
  data_type: string;
  udt_name: string;
};

describe("decaf @date -> Postgres", () => {
  let adapter: TypeORMAdapter | undefined;

  const catalog = async (table: string): Promise<CatalogColumn[]> =>
    adapter!.client.query(
      `SELECT column_name, data_type, udt_name
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1
        ORDER BY column_name`,
      [table]
    );

  beforeAll(async () => {
    // No try/catch skip: an unreachable DB must fail the suite.
    const con = await TypeORMAdapter.connect(adminConfig);
    try {
      await TypeORMAdapter.createDatabase(con, dbName);
    } catch (e: unknown) {
      if (!(e instanceof ConflictError)) throw e;
    } finally {
      await con.destroy();
    }
    adapter = new TypeORMAdapter({
      ...adminConfig,
      database: dbName,
      synchronize: true,
      logging: false,
    } as DataSourceOptions);
    await adapter.initialize();
  });

  afterAll(async () => {
    if (adapter) {
      try {
        await adapter.shutdown();
      } catch {
        /* already closed */
      }
      adapter = undefined;
    }
    // Drop the throwaway database; leave the container/volume untouched.
    const con = await TypeORMAdapter.connect(adminConfig);
    try {
      await TypeORMAdapter.deleteDatabase(con, dbName);
    } catch (e: unknown) {
      if (!(e instanceof NotFoundError)) throw e;
    } finally {
      await con.destroy();
    }
  });

  it("emits a real timestamp column for @date alone and for @date+@column", async () => {
    const cols = await catalog("date_roundtrip_timestamp");
    const byName = (name: string) => cols.find((c) => c.column_name === name);

    // @date(DEFAULT_FORMAT) alone -> timestamp (datetime design type).
    expect(byName("occurredAt")).toMatchObject({
      data_type: "timestamp without time zone",
    });
    // @date + @column -> exactly one column, still timestamp.
    expect(cols.filter((c) => c.column_name === "recordedAt")).toHaveLength(1);
    expect(byName("recordedAt")).toMatchObject({
      data_type: "timestamp without time zone",
    });
    // createdAt / updatedAt are timestamps (time tokens in their format).
    expect(byName("created_on")).toMatchObject({
      data_type: "timestamp without time zone",
    });
    expect(byName("updated_on")).toMatchObject({
      data_type: "timestamp without time zone",
    });
  });

  it("emits a real SQL date column for a date-only format", async () => {
    const cols = await catalog("date_roundtrip_dateonly");
    expect(cols.find((c) => c.column_name === "day")).toMatchObject({
      data_type: "date",
      udt_name: "date",
    });
  });

  it("preserves the timestamp instant and decaf format across create/read", async () => {
    const repo = Repository.forModel(DateRoundTripModel, adapter!.alias);
    const occurredAt = new Date(2024, 0, 2, 3, 4, 5, 678);
    const recordedAt = new Date(2023, 11, 31, 23, 59, 58, 321);

    const created = await repo.create(
      new DateRoundTripModel({ occurredAt, recordedAt })
    );
    const read = await repo.read(created.id);

    expect(read.occurredAt).toBeInstanceOf(Date);
    expect(read.recordedAt).toBeInstanceOf(Date);
    // Postgres `timestamp without time zone` keeps milliseconds; compare
    // instants (timezone-safe: TypeORM writes/reads local wall-clock).
    expect(read.occurredAt.getTime()).toBe(occurredAt.getTime());
    expect(read.recordedAt.getTime()).toBe(recordedAt.getTime());
    // The decaf format is installed on the hydrated instance.
    expect(read.occurredAt.toISOString()).toBe(
      formatDate(occurredAt, DEFAULT_FORMAT)
    );
  });

  it("preserves the local calendar date for a date-only format", async () => {
    const repo = Repository.forModel(DateOnlyRoundTripModel, adapter!.alias);
    const day = new Date(2024, 0, 2);

    const created = await repo.create(new DateOnlyRoundTripModel({ day }));
    const read = await repo.read(created.id);

    expect(read.day).toBeInstanceOf(Date);
    expect(formatDate(read.day, DATE_ONLY_FORMAT)).toBe("2024-01-02");
    // date-only => local midnight, not a UTC-dependent instant.
    expect(read.day.getFullYear()).toBe(2024);
    expect(read.day.getMonth()).toBe(0);
    expect(read.day.getDate()).toBe(2);
  });

  it("populates createdAt/updatedAt on insert and advances updatedAt on update", async () => {
    const repo = Repository.forModel(DateRoundTripModel, adapter!.alias);
    const created = await repo.create(
      new DateRoundTripModel({
        occurredAt: new Date(2024, 1, 1, 10, 0, 0, 0),
        recordedAt: new Date(2024, 1, 1, 10, 0, 0, 0),
      })
    );

    expect(created.createdAt).toBeInstanceOf(Date);
    expect(created.updatedAt).toBeInstanceOf(Date);

    const read = await repo.read(created.id);
    expect(read.createdAt).toBeInstanceOf(Date);
    expect(read.updatedAt).toBeInstanceOf(Date);
    expect(read.createdAt.getTime()).toBe(created.createdAt.getTime());

    // Distinct millisecond so a persisted timestamp advances.
    await new Promise((resolve) => setTimeout(resolve, 25));

    const updated = await repo.update(
      new DateRoundTripModel({
        ...read,
        occurredAt: new Date(2024, 1, 2, 11, 30, 0, 0),
      })
    );

    expect(updated.updatedAt.getTime()).toBeGreaterThan(
      created.updatedAt.getTime()
    );
    // createdAt is never touched by an update.
    expect(updated.createdAt.getTime()).toBe(created.createdAt.getTime());
  });
});
