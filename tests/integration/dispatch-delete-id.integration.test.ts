import { it } from "@decaf-ts/for-testing";
import mysql from "mysql2/promise";
import { DataSourceOptions } from "typeorm";

import {
  Adapter,
  column,
  Observer,
  pk,
  Repository,
  table,
} from "@decaf-ts/core";
import { Metadata, uses } from "@decaf-ts/decoration";
import { Model, model, ModelArg, required } from "@decaf-ts/decorator-validation";
import { NotFoundError, OperationKeys } from "@decaf-ts/db-decorators";

import { TypeORMAdapter } from "../../src/TypeORMAdapter";
import { TypeORMFlavour } from "../../src/constants";
import { TypeORMBaseModel } from "./baseModel";

/**
 * Live delete-event evidence for SAA-4882 / SAA-4883.
 *
 * Exercises the full Decaf observer path:
 * repository.delete/deleteAll -> TypeORMAdapter -> TypeORM repo.remove() ->
 * TypeORMEventSubscriber.afterRemove -> TypeORMDispatch -> observer.refresh.
 *
 * Runs against live PostgreSQL 16 and MySQL 8.4.
 */

@uses(TypeORMFlavour)
@table("tst_delete_event_record")
@model()
class DeleteEventRecord extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  constructor(arg?: ModelArg<DeleteEventRecord>) {
    super(arg);
  }
}

const admin = "alfred";
const adminPassword = "password";
const pgDbName = "delete_event_pg_db";
const pgUser = "delete_event_pg_user";
const pgUserPassword = "password";

const TABLE = "tst_delete_event_record";

const pgAdminConfig: DataSourceOptions = {
  type: "postgres",
  username: admin,
  password: adminPassword,
  database: "alfred",
  host: "localhost",
  port: 5432,
  ssl: false,
};

const mysqlConfig: DataSourceOptions = {
  type: "mysql",
  host: process.env.MYSQL_HOST || "localhost",
  port: Number(process.env.MYSQL_PORT || 3306),
  username: admin,
  password: adminPassword,
  database: "alfred",
  synchronize: true,
  logging: false,
};

jest.setTimeout(600000);

Model.setBuilder(Model.fromModel);

let seq = 0;
const uid = (prefix: string) => `${prefix}-${++seq}`;

const flush = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

interface ObservedEvent {
  model: any;
  operation: string;
  id: any;
  payload: any;
}

interface DialectHarness {
  name: "postgres" | "mysql";
  adapter: TypeORMAdapter;
  cleanup: () => Promise<void>;
}

const waitFor = async (
  predicate: () => boolean,
  timeoutMs = 5000,
  intervalMs = 50
): Promise<void> => {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs)
      throw new Error(`Timed out after ${timeoutMs}ms waiting for events`);
    await flush(intervalMs);
  }
};

const deleteEvents = (events: ObservedEvent[]) =>
  events.filter((event) => event.operation === OperationKeys.DELETE);

describe("TypeORM delete-event dispatch (Postgres + MySQL)", () => {
  const runDialectSuite = (
    dialect: "postgres" | "mysql",
    createHarness: () => Promise<DialectHarness>
  ) => {
    describe(`${dialect}`, () => {
      let harness: DialectHarness;
      let repo: Repository<DeleteEventRecord, TypeORMAdapter>;
      const events: ObservedEvent[] = [];
      let observer: Observer & { refresh: jest.Mock };

      beforeAll(async () => {
        harness = await createHarness();
        repo = Repository.forModel(DeleteEventRecord, harness.adapter.alias);
        observer = {
          refresh: jest.fn((model, operation, id, payload) => {
            events.push({ model, operation, id, payload });
            return Promise.resolve();
          }),
        } as any;
        repo.observe(observer);
        await flush(200);
      }, 600000);

      afterAll(async () => {
        if (repo && observer) repo.unObserve(observer);
        await flush(100);
        if (harness) await harness.cleanup();
      }, 600000);

      beforeEach(() => {
        events.length = 0;
        observer.refresh.mockClear();
      });

      const seed = async (prefix: string) => {
        const id = uid(prefix);
        const name = `name-${id}`;
        await repo.create(new DeleteEventRecord({ id, name } as any));
        return { id, name };
      };

      it("emits one DELETE event with the real deleted id and entity payload for a single delete", async () => {
        const { id, name } = await seed("single");
        events.length = 0;

        const deleted = await repo.delete(id);

        // The adapter must return the untouched model (its PK is not cleared
        // by TypeORM's remove()).
        expect(deleted.id).toBe(id);
        expect(deleted.name).toBe(name);

        await waitFor(() => deleteEvents(events).length >= 1);
        await flush(150);

        const deletes = deleteEvents(events);
        expect(deletes).toHaveLength(1);

        const [event] = deletes;
        expect(event.model).toBe(Metadata.constr(DeleteEventRecord));
        expect(event.operation).toBe(OperationKeys.DELETE);
        expect(event.id).toBe(id);
        expect(event.payload).toBeDefined();
        expect(event.payload).not.toBeNull();
        expect(`${event.payload.id}`).toBe(id);
        expect(event.payload.name).toBe(name);

        await expect(repo.read(id)).rejects.toBeInstanceOf(NotFoundError);
      });

      it("emits one DELETE event per deleted id with real ids and entity payloads for deleteAll", async () => {
        const seeds = [
          await seed("bulk-a"),
          await seed("bulk-b"),
          await seed("bulk-c"),
        ];
        const expected = new Map(seeds.map((s) => [s.id, s.name]));
        events.length = 0;

        const deleted = await repo.deleteAll(seeds.map((s) => s.id));

        expect(deleted.map((d) => `${d.id}`).sort()).toEqual(
          seeds.map((s) => s.id).sort()
        );

        await waitFor(() => deleteEvents(events).length >= seeds.length);
        await flush(200);

        const deletes = deleteEvents(events);
        expect(deletes).toHaveLength(seeds.length);

        const observedIds = deletes.map((event) => `${event.id}`);
        expect(observedIds.sort()).toEqual(seeds.map((s) => s.id).sort());
        expect(new Set(observedIds).size).toBe(seeds.length);

        for (const event of deletes) {
          expect(event.model).toBe(Metadata.constr(DeleteEventRecord));
          expect(event.operation).toBe(OperationKeys.DELETE);
          expect(Array.isArray(event.id)).toBe(false);
          expect(event.payload).toBeDefined();
          expect(event.payload).not.toBeNull();
          expect(`${event.payload.id}`).toBe(`${event.id}`);
          expect(event.payload.name).toBe(expected.get(`${event.id}`));
        }

        for (const s of seeds)
          await expect(repo.read(s.id)).rejects.toBeInstanceOf(NotFoundError);
      });
    });
  };

  runDialectSuite("postgres", async () => {
    const adminCon = await TypeORMAdapter.connect(pgAdminConfig);
    try {
      await TypeORMAdapter.deleteDatabase(adminCon, pgDbName, pgUser);
    } catch (e: unknown) {
      if (!(e instanceof NotFoundError)) throw e;
    }
    try {
      await TypeORMAdapter.deleteUser(adminCon, pgUser, admin);
    } catch (e: unknown) {
      if (!(e instanceof NotFoundError)) throw e;
    }
    await TypeORMAdapter.createDatabase(adminCon, pgDbName);
    await adminCon.destroy();
    const dbCon = await TypeORMAdapter.connect(
      Object.assign({}, pgAdminConfig, { database: pgDbName })
    );
    await TypeORMAdapter.createUser(dbCon, pgDbName, pgUser, pgUserPassword);
    await TypeORMAdapter.createNotifyFunction(dbCon, pgUser);
    await dbCon.destroy();

    const adapter = new TypeORMAdapter({
      type: "postgres",
      host: "localhost",
      port: 5432,
      username: pgUser,
      password: pgUserPassword,
      database: pgDbName,
      synchronize: true,
      logging: false,
    });
    await adapter.initialize();

    return {
      name: "postgres" as const,
      adapter,
      cleanup: async () => {
        try {
          await adapter.shutdown();
        } catch {
          // adapter may not have initialised if beforeAll failed
        }
        Adapter.unregister(adapter.alias);
        (Repository as any)._cache = {};
        const con = await TypeORMAdapter.connect(pgAdminConfig);
        await TypeORMAdapter.deleteDatabase(con, pgDbName, pgUser);
        await TypeORMAdapter.deleteUser(con, pgUser, admin);
        await con.destroy();
      },
    };
  });

  runDialectSuite("mysql", async () => {
    const con = await mysql.createConnection({
      host: process.env.MYSQL_HOST || "localhost",
      port: Number(process.env.MYSQL_PORT || 3306),
      user: admin,
      password: adminPassword,
      database: "alfred",
    });
    await con.query(`DROP TABLE IF EXISTS \`${TABLE}\``);

    const adapter = new TypeORMAdapter(mysqlConfig);
    await adapter.initialize();

    return {
      name: "mysql" as const,
      adapter,
      cleanup: async () => {
        try {
          await adapter.shutdown();
        } catch {
          // adapter may not have initialised if beforeAll failed
        }
        Adapter.unregister(adapter.alias);
        (Repository as any)._cache = {};
        try {
          await con.query(`DROP TABLE IF EXISTS \`${TABLE}\``);
        } finally {
          await con.end().catch(() => undefined);
        }
      },
    };
  });
});
