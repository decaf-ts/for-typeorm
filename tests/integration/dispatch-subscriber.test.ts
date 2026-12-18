import { it } from "@decaf-ts/for-testing";
import { TypeORMEventSubscriber } from "../../src/TypeORMEventSubscriber";
import { OperationKeys } from "@decaf-ts/db-decorators";
import { table, pk, EventIds } from "@decaf-ts/core";
import { model, ModelArg } from "@decaf-ts/decorator-validation";
import { TypeORMFlavour } from "../../src/constants";
import { TypeORMBaseModel } from "./baseModel";
import { TypeORMDispatch } from "../../src/TypeORMDispatch";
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
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids, payload: args[0] });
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
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids, payload: args[0] });
    };
    const sub = new TypeORMEventSubscriber(
      {
        logCtx: () => new Context(),
        context: () => new Context(),
      } as any,
      handler
    );

    const removed = new SubscriberModel({ id: 7 });
    await sub.afterRemove({
      entity: removed,
      metadata: { target: Metadata.constr(SubscriberModel) },
    } as any);

    expect(calls.length).toBe(1);
    expect(calls[0].tableName).toBe(Metadata.constr(SubscriberModel));
    expect(calls[0].op).toBe(OperationKeys.DELETE);
    expect(calls[0].ids).toEqual(7);
    expect(calls[0].payload).toBe(removed);
  });

  it("afterRemove resolves constructor from databaseEntity, entity or metadata.target", async () => {
    const calls: any[] = [];
    const handler = (
      tableName: string | Constructor,
      op: OperationKeys | string,
      ids: EventIds,
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids, payload: args[0] });
    };
    const sub = new TypeORMEventSubscriber(
      {
        logCtx: () => new Context(),
        context: () => new Context(),
      } as any,
      handler
    );

    const databaseEntity = new SubscriberModel({ id: 11 });
    const entity = new SubscriberModel({ id: 99 });
    await sub.afterRemove({
      databaseEntity,
      entity,
      metadata: { target: Metadata.constr(SubscriberModel) },
    } as any);

    await sub.afterRemove({
      entityId: 21,
      metadata: { target: Metadata.constr(SubscriberModel) },
    } as any);

    const pkEntity = new SubscriberModel({ id: 33 });
    await sub.afterRemove({
      entity: pkEntity,
      metadata: { target: Metadata.constr(SubscriberModel) },
    } as any);

    expect(calls).toHaveLength(3);
    expect(calls[0].tableName).toBe(Metadata.constr(SubscriberModel));
    expect(calls[0].ids).toEqual(11);
    expect(calls[0].payload).toBe(databaseEntity);
    expect(calls[1].tableName).toBe(Metadata.constr(SubscriberModel));
    expect(calls[1].ids).toEqual(21);
    expect(calls[1].payload).toEqual({});
    expect(calls[2].tableName).toBe(Metadata.constr(SubscriberModel));
    expect(calls[2].ids).toEqual(33);
    expect(calls[2].payload).toBe(pkEntity);
    expect(calls[2].payload.id).toEqual(33);
  });

  it("afterRemove prefers the databaseEntity primary key over entityId and entity pk", async () => {
    const calls: any[] = [];
    const handler = (
      tableName: string | Constructor,
      op: OperationKeys | string,
      ids: EventIds,
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids, payload: args[0] });
    };
    const sub = new TypeORMEventSubscriber(
      {
        logCtx: () => new Context(),
        context: () => new Context(),
      } as any,
      handler
    );

    const databaseEntity = new SubscriberModel({ id: 55 });
    await sub.afterRemove({
      databaseEntity,
      entity: new SubscriberModel({ id: 66 }),
      entityId: 77,
      metadata: { target: Metadata.constr(SubscriberModel) },
    } as any);

    expect(calls).toHaveLength(1);
    expect(calls[0].ids).toEqual(55);
    expect(calls[0].payload).toBe(databaseEntity);
  });

  it("ignores junction-style afterRemove events without calling handler or throwing", async () => {
    const calls: any[] = [];
    const handler = (
      tableName: string | Constructor,
      op: OperationKeys | string,
      ids: EventIds,
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids, payload: args[0] });
    };
    const sub = new TypeORMEventSubscriber(
      {
        logCtx: () => new Context(),
        context: () => new Context(),
      } as any,
      handler
    );

    await expect(
      sub.afterRemove({
        entity: undefined,
        databaseEntity: undefined,
        metadata: { target: "tst_subscriber_junction" },
        entityId: { ownerId: 1, tagId: 2 },
      } as any)
    ).resolves.toBeUndefined();

    expect(calls).toHaveLength(0);
  });

  it("ignores afterInsert events when entity is undefined (junction insert)", async () => {
    const calls: any[] = [];
    const handler = (
      tableName: string | Constructor,
      op: OperationKeys | string,
      ids: EventIds,
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids, payload: args[0] });
    };
    const sub = new TypeORMEventSubscriber(
      {
        logCtx: () => new Context(),
        context: () => new Context(),
      } as any,
      handler
    );

    await expect(
      sub.afterInsert({
        entity: undefined,
        entityId: { ownerId: 1, tagId: 2 },
        metadata: { target: "tst_subscriber_junction" },
      } as any)
    ).resolves.toBeUndefined();

    expect(calls).toHaveLength(0);
  });

  it("invokes handler on afterUpdate with correct payload", async () => {
    const calls: any[] = [];
    const handler = (
      tableName: string | Constructor,
      op: OperationKeys | string,
      ids: EventIds,
      ...args: ContextualArgs<any>
    ) => {
      calls.push({ tableName, op, ids, payload: args[0] });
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
});
