import { it } from "@decaf-ts/for-testing";

import {
  column,
  Observer,
  pk,
  Repository,
  table,
} from "@decaf-ts/core";
import { uses } from "@decaf-ts/decoration";
import { model, Model, ModelArg } from "@decaf-ts/decorator-validation";
import {
  ConflictError,
  NotFoundError,
  OperationKeys,
} from "@decaf-ts/db-decorators";
import { DataSource, DataSourceOptions } from "typeorm";

import { TypeORMAdapter } from "../../src/TypeORMAdapter";
import { TypeORMDispatch } from "../../src/TypeORMDispatch";
import { TypeORMEventSubscriber } from "../../src/TypeORMEventSubscriber";
import { TypeORMFlavour } from "../../src/constants";

/**
 * Regression coverage for DECAF-895.
 *
 * A TypeORM `EntitySubscriber` is attached to the adapter's `DataSource` when
 * an observer registers and must be removed when the last observer leaves.
 * If it is *not* removed, the subscriber outlives the dispatch:
 * `Adapter.unObserve()` clears `dispatch.adapter` synchronously, so a later
 * write reaches `TypeORMDispatch.notificationHandler()` -> `logCtx()` with no
 * adapter and throws `InternalError: Adapter not set yet`. Because
 * `afterInsert()` does not await the handler, that rejection escapes as an
 * unhandled rejection and (Node >= 15) terminates the process - which is what
 * a boot/seed process reports as `Boot process exited with code 1`.
 */

@uses(TypeORMFlavour)
@table("tst_dispatch_unobserve")
@model()
class DispatchLifecycleModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @column("name")
  name!: string;

  constructor(arg?: ModelArg<DispatchLifecycleModel>) {
    super(arg);
  }
}

const admin = "alfred";
const admin_password = "password";
const user = "dispatch_unobserve_user";
const user_password = "password";
const dbHost = process.env.TYPEORM_HOST || "localhost";
const dbPort = Number(process.env.POSTGRES_PORT ?? 5432);
const dbName = "dispatch_unobserve_db";

const config: DataSourceOptions = {
  type: "postgres",
  username: admin,
  password: admin_password,
  database: "alfred",
  host: dbHost,
  port: dbPort,
  ssl: false,
};

const typeOrmCfg: DataSourceOptions = {
  type: "postgres",
  host: dbHost,
  port: dbPort,
  username: user,
  password: user_password,
  database: dbName,
  synchronize: true,
  logging: false,
};

jest.setTimeout(500000);

const flush = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms));

let con: DataSource;
let adapter: TypeORMAdapter;
let seq = 0;

function observerSpy(): Observer & { refresh: jest.Mock } {
  return {
    refresh: jest.fn().mockResolvedValue(undefined),
  } as any;
}

function currentDispatch(): TypeORMDispatch {
  const d = (adapter as any).dispatch as TypeORMDispatch | undefined;
  if (!d) throw new Error("adapter has no dispatch - did the observer register?");
  return d;
}

function currentSubscriber(): TypeORMEventSubscriber | undefined {
  return (currentDispatch() as any).subscriber as
    | TypeORMEventSubscriber
    | undefined;
}

async function write(
  repo: Repository<DispatchLifecycleModel>,
  prefix: string
): Promise<DispatchLifecycleModel> {
  return repo.create(
    new DispatchLifecycleModel({ id: ++seq, name: `${prefix}-${seq}` })
  ) as Promise<DispatchLifecycleModel>;
}

describe("TypeORM dispatch un-observe lifecycle (live db)", () => {
  let repo: Repository<DispatchLifecycleModel>;

  beforeAll(async () => {
    con = await TypeORMAdapter.connect(config);
    expect(con).toBeDefined();

    try {
      await TypeORMAdapter.deleteDatabase(con, dbName, user);
    } catch (e: unknown) {
      if (!(e instanceof NotFoundError)) throw e;
    }
    try {
      await TypeORMAdapter.deleteUser(con, user, admin);
    } catch (e: unknown) {
      if (!(e instanceof NotFoundError)) throw e;
    }
    try {
      await TypeORMAdapter.createDatabase(con, dbName);
      await con.destroy();
      con = await TypeORMAdapter.connect(
        Object.assign({}, config, { database: dbName })
      );
      await TypeORMAdapter.createUser(con, dbName, user, user_password);
      await TypeORMAdapter.createNotifyFunction(con, user);
      await con.destroy();
      con = undefined as unknown as DataSource;
    } catch (e: unknown) {
      if (!(e instanceof ConflictError)) throw e;
    }

    adapter = new TypeORMAdapter(typeOrmCfg);
    await adapter.initialize();
    repo = Repository.forModel(DispatchLifecycleModel);
  });

  afterAll(async () => {
    if (con) await con.destroy();
    await adapter?.shutdown();
    con = await TypeORMAdapter.connect(config);
    await TypeORMAdapter.deleteDatabase(con, dbName, user);
    await TypeORMAdapter.deleteUser(con, user, admin);
    await con.destroy();
  });

  it("delivers events to a live observer and registers the subscriber", async () => {
    const observer = observerSpy();
    repo.observe(observer);
    await flush();

    const sub = currentSubscriber();
    expect(sub).toBeInstanceOf(TypeORMEventSubscriber);
    expect(adapter.client.subscribers).toContain(sub);

    await write(repo, "observed");
    await flush();

    expect(observer.refresh).toHaveBeenCalledTimes(1);
    expect(observer.refresh).toHaveBeenCalledWith(
      expect.anything(),
      OperationKeys.CREATE,
      expect.anything(),
      expect.anything(),
      expect.anything()
    );

    repo.unObserve(observer);
    await flush();
  });

  it("removes the TypeORM subscriber when the last observer unsubscribes", async () => {
    const observer = observerSpy();
    repo.observe(observer);
    await flush();

    const sub = currentSubscriber();
    const dataSource = adapter.client;
    expect(sub).toBeInstanceOf(TypeORMEventSubscriber);
    expect(dataSource.subscribers).toContain(sub);

    // Last observer leaves (e.g. a transient repository/service is torn down
    // during boot). `Adapter.unObserve()` starts `dispatch.close()` without
    // awaiting it and clears `dispatch.adapter` synchronously.
    repo.unObserve(observer);
    await flush();

    expect((currentDispatch() as any).adapter).toBeUndefined();
    expect((currentDispatch() as any).subscriber).toBeUndefined();
    expect(dataSource.subscribers).not.toContain(sub);
  });

  it("does not crash the next write with 'Adapter not set yet'", async () => {
    const observer = observerSpy();
    repo.observe(observer);
    await flush();

    const sub = currentSubscriber();
    expect(sub).toBeInstanceOf(TypeORMEventSubscriber);
    expect(adapter.client.subscribers).toContain(sub);

    repo.unObserve(observer);
    await flush();

    // The write below would, on a leaked subscriber, invoke afterInsert ->
    // notificationHandler -> logCtx with `dispatch.adapter === undefined`.
    const captured: unknown[] = [];
    const onUnhandled = (reason: unknown) => captured.push(reason);

    let writeError: unknown;
    process.on("unhandledRejection", onUnhandled);
    try {
      await write(repo, "after-unobserve");
      await flush(200);
    } catch (e: unknown) {
      writeError = e;
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }

    const failures = [writeError, ...captured].filter(
      (e): e is Error => typeof e !== "undefined"
    );
    expect(failures.map((e) => `${e.name}: ${e.message}`)).toEqual([]);
  });

  it("ignores late events that land after the adapter was cleared", async () => {
    // A write already in flight when the last observer left can still invoke
    // the subscriber: `Adapter.unObserve()` clears the dispatch adapter
    // synchronously, before the asynchronous `close()` detaches the subscriber.
    // Such events must be ignored, not rejected.
    const observer = observerSpy();
    repo.observe(observer);
    await flush();

    const liveDispatch = currentDispatch();
    repo.unObserve(observer);
    await flush();

    expect((liveDispatch as any).adapter).toBeUndefined();
    await expect(
      (liveDispatch as any).notificationHandler(
        DispatchLifecycleModel,
        OperationKeys.CREATE,
        1
      )
    ).resolves.toBeUndefined();
  });

  it("wires a fresh subscriber when observers register again", async () => {
    // Guards against the inverse bug: a stale `this.subscriber` reference makes `attachSubscriber()` on the next observe() a no-op.
    const first = observerSpy();
    repo.observe(first);
    await flush();

    const stale = currentSubscriber();
    expect(stale).toBeInstanceOf(TypeORMEventSubscriber);

    repo.unObserve(first);
    await flush();

    const second = observerSpy();
    repo.observe(second);
    await flush();

    const fresh = currentSubscriber();
    expect(fresh).toBeInstanceOf(TypeORMEventSubscriber);
    expect(fresh).not.toBe(stale);
    expect(adapter.client.subscribers).toContain(fresh);
    expect(adapter.client.subscribers).not.toContain(stale);

    await write(repo, "reobserved");
    await flush();

    expect(second.refresh).toHaveBeenCalledTimes(1);

    repo.unObserve(second);
    await flush();
  });
});
