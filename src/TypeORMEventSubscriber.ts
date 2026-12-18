import {
  EntitySubscriberInterface,
  EventSubscriber,
  InsertEvent,
  RemoveEvent,
  UpdateEvent,
} from "typeorm";
import { Adapter, ContextualArgs, EventIds } from "@decaf-ts/core";
import { DBKeys, InternalError, OperationKeys } from "@decaf-ts/db-decorators";
import { Constructor, Metadata } from "@decaf-ts/decoration";
import { TypeORMContext } from "./TypeORMAdapter";
import { Model } from "@decaf-ts/decorator-validation";

/**
 * @description Checks whether a value is a Decaf model constructor.
 * @summary Rejects non-functions and the built-in `Object`, `Function`, and
 * `String` constructors, then accepts the value only when its Decaf metadata
 * carries a non-empty `DBKeys.ID` record. Used to resolve the model
 * constructor from TypeORM remove events before falling back to the event's
 * metadata target.
 * @param {unknown} candidate - The value to inspect.
 * @returns {boolean} `true` when the value is a constructor with non-empty `DBKeys.ID` metadata, otherwise `false`.
 * @function isDecafModelConstructor
 * @memberOf module:for-typeorm
 * @private
 */
function isDecafModelConstructor(candidate: unknown): candidate is Constructor {
  if (typeof candidate !== "function") return false;
  if (
    candidate === Object ||
    candidate === Function ||
    candidate === String
  )
    return false;
  const idMeta = Metadata.get(candidate as Constructor, DBKeys.ID) as
    | Record<string, unknown>
    | undefined;
  return !!idMeta && Object.keys(idMeta).length > 0;
}

/**
 * @description TypeORM event subscriber that forwards entity lifecycle events to the adapter.
 * @summary Listens for insert, update, and remove events emitted by TypeORM and notifies the Decaf.ts adapter so that observers can be updated accordingly.
 * @param {TypeORMAdapter} adapter The TypeORM adapter used to propagate events and look up metadata.
 * @class
 * @example
 * // Registering the subscriber when creating a DataSource
 * // dataSourceOptions.subscribers = [new TypeORMEventSubscriber(adapter)];
 *
 * @mermaid
 * sequenceDiagram
 *   participant TypeORM
 *   participant Subscriber as TypeORMEventSubscriber
 *   participant Adapter as TypeORMAdapter
 *   participant Observers
 *
 *   TypeORM->>Subscriber: afterInsert(entity)
 *   Subscriber->>Adapter: updateObservers(table, CREATE, [id])
 *   Adapter->>Observers: notify(table, CREATE, [id])
 *
 *   TypeORM->>Subscriber: afterUpdate(event)
 *   Subscriber->>Adapter: updateObservers(table, UPDATE, [id])
 *   Adapter->>Observers: notify(table, UPDATE, [id])
 *
 *   TypeORM->>Subscriber: afterRemove(event)
 *   Subscriber->>Adapter: updateObservers(table, DELETE, [id])
 *   Adapter->>Observers: notify(table, DELETE, [id])
 */
@EventSubscriber()
export class TypeORMEventSubscriber implements EntitySubscriberInterface {
  constructor(
    protected adapter: Adapter<any, any, any, TypeORMContext>,
    protected readonly handler: (
      tableName: string | Constructor,
      operation: OperationKeys,
      ids: EventIds,
      ...args: ContextualArgs<TypeORMContext>
    ) => void
  ) {
    if (!this.adapter)
      throw new InternalError(`Missing adapter. Should not be possible`);
  }

  /**
   * @description Detaches this subscriber from its TypeORM DataSource
   * @summary Removes this subscriber from the DataSource subscriber list so
   * TypeORM stops invoking it. The adapter captured at construction time is
   * used because the dispatch's adapter reference is already cleared when the
   * asynchronous close runs.
   * @return {void}
   */
  detach(): void {
    const subscribers = (this.adapter.client as any)?.subscribers as
      | Array<any>
      | undefined;
    if (!subscribers) return;
    const idx = subscribers.indexOf(this);
    if (idx >= 0) subscribers.splice(idx, 1);
  }

  /**
   * @description Handles post-insert events.
   * @summary Notifies observers about a create operation for the inserted
   * entity by forwarding the entity constructor, `OperationKeys.CREATE`,
   * `event.entityId`, and `event.entity` to the handler. Returns without
   * calling the handler when `event` or `event.entity` is missing, as happens
   * for junction-table insert events that only carry a composite `entityId`.
   * @param {InsertEvent<any>} event The TypeORM insert event.
   * @returns {Promise<void>} A promise that resolves when the create event has been forwarded or ignored.
   */
  async afterInsert(event: InsertEvent<any>): Promise<any> {
    if (!event?.entity) return;
    const constructor = event.entity.constructor;
    const ctx = await this.adapter.context(
      OperationKeys.CREATE,
      {},
      constructor
    );
    this.handler(
      constructor,
      OperationKeys.CREATE,
      event.entityId as any,
      event.entity,
      ctx
    );
  }

  /**
   * @description Handles post-remove events.
   * @summary Notifies observers about a delete operation for the removed
   * entity with the real deleted id and entity payload. Ignores junction-table
   * remove events: when `event.metadata.target` is not a function (for example
   * a junction table name string), or when none of the candidate constructors
   * resolves to a Decaf model, the method returns without calling the handler.
   * The model constructor is resolved in order from `event.databaseEntity`,
   * `event.entity`, then `event.metadata.target`, accepting only constructors
   * that pass `isDecafModelConstructor`. The deleted id prefers the primary
   * key from `event.databaseEntity`, then falls back to `event.entityId`, then
   * to the primary key on `event.entity`. The payload is
   * `event.databaseEntity ?? event.entity ?? {}`. The handler receives the
   * resolved constructor, `OperationKeys.DELETE`, the resolved id, the payload,
   * and the delete context.
   * @param {RemoveEvent<any>} event The TypeORM remove event.
   * @returns {Promise<void>} A promise that resolves when the delete event has been forwarded or ignored.
   */
  async afterRemove(event: RemoveEvent<any>): Promise<any> {
    const databaseEntity = event.databaseEntity as
      | Record<string, any>
      | undefined;
    const entity = event.entity as Record<string, any> | undefined;
    const target = event.metadata?.target;
    if (typeof target !== "function") return;
    let constructor: Constructor | undefined;
    if (isDecafModelConstructor(databaseEntity?.constructor))
      constructor = databaseEntity!.constructor as Constructor;
    else if (isDecafModelConstructor(entity?.constructor))
      constructor = entity!.constructor as Constructor;
    else if (isDecafModelConstructor(target))
      constructor = target as Constructor;
    if (!constructor) return;
    const pk = Model.pk(constructor) as string;
    const id = databaseEntity?.[pk] ?? event.entityId ?? entity?.[pk];
    const payload = databaseEntity ?? entity ?? {};
    const ctx = await this.adapter.context(
      OperationKeys.DELETE,
      {},
      constructor
    );
    this.handler(constructor, OperationKeys.DELETE, id, payload, ctx);
  }

  /**
   * @description Handles post-update events.
   * @summary Notifies observers about an update operation for the modified entity.
   * @param {UpdateEvent<any>} event The TypeORM update event.
   * @return {Promise<any>|void} A promise when async or void otherwise.
   */
  async afterUpdate(event: UpdateEvent<any>): Promise<any> {
    const constructor = event.databaseEntity.constructor;
    const ctx = await this.adapter.context(
      OperationKeys.UPDATE,
      {},
      constructor
    );
    return this.handler(
      constructor,
      OperationKeys.UPDATE,
      (event.entity as any)[Model.pk(constructor) as any],
      event.entity,
      ctx
    );
  }
}
