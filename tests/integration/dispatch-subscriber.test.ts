import { it } from "@decaf-ts/for-testing";
import { TypeORMEventSubscriber } from "../../src/TypeORMEventSubscriber";
import { OperationKeys } from "@decaf-ts/db-decorators";
import { table, pk, EventIds } from "@decaf-ts/core";
import { model, ModelArg } from "@decaf-ts/decorator-validation";
import { TypeORMFlavour } from "../../src/constants";
import { TypeORMBaseModel } from "./baseModel";
import { TypeORMDispatch } from "../../src/TypeORMDispatch";
import { TypeORMAdapter } from "../../src/TypeORMAdapter";
import { Constructor, Metadata, uses } from "@decaf-ts/decoration";
import { ContextualArgs } from "@decaf-ts/core";
import { Context } from "@decaf-ts/db-decorators";
import { Logging } from "@decaf-ts/logging";

@uses(TypeORMFlavour)
@table("tst_subscriber")
@model()
class SubscriberModel extends TypeORMBaseModel {
  @pk({ type: "Number" })
  id!: number;

  constructor(arg?: ModelArg<SubscriberModel>) {
    super(arg);
  }
}

describe("TypeORMEventSubscriber", () => {
  it("invokes handler on afterInsert with correct payload", async () => {
    const calls: any[] = [];
    const handler = (
      tableName: string | Constructor,
      op: OperationKeys | string,
      ids: EventIds,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids });
    };
    const sub = new TypeORMEventSubscriber(
      {
        logCtx: () => new Context(),
        context: () => new Context(),
      } as any,
      handler
    );

    const created = new SubscriberModel({ id: 1 });
    await sub.afterInsert({ entity: created, entityId: 1 } as any);

    expect(calls.length).toBe(1);
    expect(calls[0].tableName).toBe(Metadata.constr(SubscriberModel));
    expect(calls[0].op).toBe(OperationKeys.CREATE);
    expect(calls[0].ids).toEqual(1);
  });

  it("invokes handler on afterRemove with correct payload", async () => {
    const calls: any[] = [];
    const handler = (
      tableName: string | Constructor,
      op: OperationKeys | string,
      ids: EventIds,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids });
    };
    const sub = new TypeORMEventSubscriber(
      {
        logCtx: () => new Context(),
        context: () => new Context(),
      } as any,
      handler
    );

    const removed = new SubscriberModel({ id: 7 });
    await sub.afterRemove({ metadata: { target: removed } } as any);

    expect(calls.length).toBe(1);
    expect(calls[0].op).toBe(OperationKeys.DELETE);
    expect(calls[0].ids).toEqual("");
  });

  it("invokes handler on afterUpdate with correct payload", async () => {
    const calls: any[] = [];
    const handler = (
      tableName: string | Constructor,
      op: OperationKeys | string,
      ids: EventIds,
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids });
    };
    const sub = new TypeORMEventSubscriber(
      {
        logCtx: () => new Context(),
        context: () => new Context(),
      } as any,
      handler
    );

    const before = new SubscriberModel({ id: 9 });
    await sub.afterUpdate({ databaseEntity: before, entity: { id: 9 } } as any);

    expect(calls.length).toBe(1);
    expect(calls[0].tableName).toBe(Metadata.constr(SubscriberModel));
    expect(calls[0].op).toBe(OperationKeys.UPDATE);
    expect(calls[0].ids).toEqual(9);
  });
});

describe("TypeORMDispatch.notificationHandler", () => {
  it("logs error when updateObservers throws", async () => {
    const dispatch = new TypeORMDispatch();
    const ctx = new Context().accumulate({ logger: Logging.get() });
    (dispatch as any).adapter = {
      logCtx: () => ({
        log: Logging.get(),
        ctx,
        ctxArgs: [ctx],
      }),
    };
    // Force an error inside notificationHandler
    const original = (dispatch as any).updateObservers.bind(dispatch);
    (dispatch as any).updateObservers = async () => {
      throw new Error("boom");
    };
    await (dispatch as any).notificationHandler(
      SubscriberModel,
      OperationKeys.DELETE,
      [2],
      ctx
    );
    // restore to avoid side effects
    (dispatch as any).updateObservers = original;
  });

  it("ignores late notifications once the dispatch has no adapter", async () => {
    const dispatch = new TypeORMDispatch();

    // This is the state left by `Adapter.unObserve()`: the adapter is cleared
    // immediately, while the asynchronous close (and subscriber detach) has not
    // run yet. A TypeORM event arriving in that window must not throw.
    await expect(
      (dispatch as any).notificationHandler(
        SubscriberModel,
        OperationKeys.CREATE,
        1
      )
    ).resolves.toBeUndefined();
  });
});

describe("TypeORMDispatch.close", () => {
  it("detaches the subscriber even when the adapter was already cleared", async () => {
    const dispatch = new TypeORMDispatch();
    const subscribers: any[] = [];
    const adapter = { client: { subscribers } } as any;
    const subscriber = new TypeORMEventSubscriber(adapter, () => undefined);
    subscribers.push(subscriber);
    (dispatch as any).subscriber = subscriber;
    // `Adapter.unObserve()` clears this synchronously before close() runs.
    (dispatch as any).adapter = undefined;

    const closing = (dispatch as any).close();
    // Detach happens synchronously, before the first await, so a new observer
    // registering while close is still running cannot inherit a stale subscriber.
    expect(subscribers).not.toContain(subscriber);
    await closing;

    expect((dispatch as any).subscriber).toBeUndefined();
  });
});

describe("TypeORMDispatch lifecycle", () => {
  it("detaches on last observer and survives the next write (PTP-1196 regression)", async () => {
    const alias = `typeorm-dispatch-regression-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2)}`;
    const adapter = new TypeORMAdapter(
      {
        type: "postgres",
        host: "localhost",
        port: 5432,
        username: "test",
        password: "test",
        database: "test",
      } as any,
      alias
    );

    // Drive the dispatch without a real DataSource: it only needs the
    // subscriber list and an initialized client.
    const subscribers: any[] = [];
    (adapter as any)._client = {
      isInitialized: true,
      subscribers,
      initialize: async () => undefined,
    };

    const observer = { refresh: async () => undefined };
    const unsubscribe = adapter.observe(observer);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const dispatch = (adapter as any).dispatch as TypeORMDispatch;
    const subscriber = (dispatch as any)
      .subscriber as TypeORMEventSubscriber;
    expect(subscriber).toBeDefined();
    expect(subscribers).toContain(subscriber);

    // Last observer leaves. `Adapter.unObserve()` clears the dispatch adapter
    // synchronously, then close() runs asynchronously.
    unsubscribe();
    await new Promise((resolve) => setTimeout(resolve, 0));

    // The stale subscriber must be gone; otherwise it stays registered on the
    // DataSource forever and crashes the process on the next write.
    expect(subscribers).not.toContain(subscriber);
    expect((dispatch as any).subscriber).toBeUndefined();

    // A write already in flight can still invoke the old subscriber. It must be
    // ignored, not throw "Adapter not set yet" as an unhandled rejection.
    await expect(
      (subscriber as any).handler(SubscriberModel, OperationKeys.CREATE, 1)
    ).resolves.toBeUndefined();
  });
});
