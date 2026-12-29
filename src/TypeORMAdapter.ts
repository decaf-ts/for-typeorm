/* eslint-disable no-fallthrough */

import {
  Adapter,
  type AdapterFlags,
  Cascade,
  CascadeMetadata,
  ConnectionError,
  Context,
  ContextLock,
  ContextOf,
  ContextualArgs,
  ExtendedRelationsMetadata,
  JoinTableMultipleColumnsOptions,
  JoinTableOptions,
  MaybeContextualArg,
  noValidateOnCreate,
  noValidateOnCreateUpdate,
  cascadeDelete,
  oneToManyOnDelete,
  oneToOneOnDelete,
  OrderDirection,
  Paginator,
  PersistenceKeys,
  pkOnCreate,
  PreparedModel,
  RawResult,
  relation,
  RelationsMetadata,
  Repository,
  Sequence,
  type SequenceOptions,
} from "@decaf-ts/core";
import { reservedAttributes, TypeORMFlavour } from "./constants";
import {
  BaseError,
  ConflictError,
  DBKeys,
  DEFAULT_ERROR_MESSAGES as DB_DEFAULT_ERROR_MESSAGES,
  generated,
  InternalError,
  NotFoundError,
  onCreate,
  onCreateUpdate,
  onDelete,
  onUpdate,
  OperationKeys,
  PrimaryKeyType,
  readonly,
  UpdateValidationKeys,
  ValidationError,
} from "@decaf-ts/db-decorators";
import { final, Logging } from "@decaf-ts/logging";
import {
  apply,
  type Constructor,
  Decoration,
  Metadata,
  prop,
  propMetadata,
} from "@decaf-ts/decoration";
import {
  date,
  list,
  MaxLengthValidatorOptions,
  MaxValidatorOptions,
  MinLengthValidatorOptions,
  MinValidatorOptions,
  Model,
  ModelConstructor,
  PatternValidatorOptions,
  required,
  type,
  Validation,
  ValidationKeys,
  ValidatorOptions,
} from "@decaf-ts/decorator-validation";
import { IndexError } from "./errors";
import { TypeORMPaginator, TypeORMStatement } from "./query";
import { TypeORMSequence } from "./sequences";
import { generateIndexes } from "./indexes";
import {
  TypeORMDriver,
  TypeORMFlags,
  TypeORMQuery,
  detectTypeORMDriver,
} from "./types";
import { TypeORMRepository } from "./TypeORMRepository";
import { TypeORMContextLock } from "./TypeORMContextLock";
import {
  isTypeORMReadonly,
  isTypeORMTransient,
  markTypeORMReadonly,
  markTypeORMTransient,
  registerTypeORMIndex,
} from "./entityFlags";
import { TypeORMDispatch } from "./TypeORMDispatch";
import { convertJsRegexToPostgres, splitEagerRelations } from "./utils";
import {
  ColumnOptions,
  ColumnType,
  DataSource,
  EntityMetadata,
  FindOneOptions,
  getMetadataArgsStorage,
  In,
  InsertResult,
  JoinColumn,
  JoinColumnOptions,
  JoinTable,
  RelationOptions,
  Repository as Rep,
  SelectQueryBuilder,
  VersionColumn,
} from "typeorm";
import { DataSourceOptions } from "typeorm/data-source/DataSourceOptions";
import { Column } from "./overrides/Column";
import { aggregateOrNewColumn } from "./overrides/utils";
import { UpdateDateColumn } from "./overrides/UpdateDateColumn";
import { CreateDateColumn } from "./overrides/CreateDateColumn";
import { OneToOne } from "./overrides/OneToOne";
import { OneToMany } from "./overrides/OneToMany";
import { ManyToOne } from "./overrides/ManyToOne";
import { ManyToMany } from "./overrides/ManyToMany";
import { PrimaryGeneratedColumn } from "./overrides/PrimaryGeneratedColumn";
import { PrimaryColumn } from "./overrides/PrimaryColumn";
import { Entity } from "./overrides/Entity";
import { PostgresDataSourceOptions } from "typeorm/driver/postgres/PostgresDataSourceOptions";

/**
 * @description Context type used during a TypeORM adapter operation.
 * @summary Context type used during a TypeORM adapter operation.
 */
export type TypeORMContext = Context<TypeORMFlags>;

/**
 * @description Primitive-valued Postgres session settings resolved for a transaction
 * @summary A readonly `name -> value` map the adapter normalizes into strings
 * and binds transaction-locally on Postgres via `set_config`. Produced by a
 * {@link TypeORMContextSessionBinding} resolver.
 * @typedef {Readonly<Record<string, string | number | boolean>>} TypeORMSessionSettings
 */
export type TypeORMSessionSettings = Readonly<
  Record<string, string | number | boolean>
>;

/**
 * @description Configurable resolver mapping a request context to session settings
 * @summary Supplied through {@link TypeORMAdapterOptions.sessionBinding} and
 * invoked at transaction start with the request context (if any). Return the
 * settings to bind, or `undefined` (or nothing) to bind none - fail closed,
 * Postgres RLS then denies protected-row access. Must be synchronous and
 * side-effect free: the adapter swallows and warns on a throwing resolver and
 * leaves the settings unbound.
 * @typedef {function(TypeORMContext=): (TypeORMSessionSettings|undefined|void)} TypeORMContextSessionBinding
 */
export type TypeORMContextSessionBinding = (
  context?: TypeORMContext
) => TypeORMSessionSettings | undefined | void;

/**
 * @description TypeORM adapter constructor options
 * @summary TypeORM `DataSourceOptions` extended with the optional
 * `sessionBinding` resolver. The `sessionBinding` key is destructured off
 * before the remaining options reach the `DataSource`, so wiring the binding
 * is configuration only - no subclassing or method overrides - and TypeORM
 * never sees the extra key.
 * @typedef {Object} TypeORMAdapterOptions
 * @property {TypeORMContextSessionBinding} [sessionBinding] - Resolves the session settings to bind at transaction start; applied by {@link TypeORMContextLock}.
 */
export type TypeORMAdapterOptions = DataSourceOptions & {
  sessionBinding?: TypeORMContextSessionBinding;
};

/**
 * @description Detects a time-of-day token in a decaf date format string.
 * @summary Matches `H`/`h` (hours), `m`/`s` (minutes/seconds), and `S`
 * (milliseconds). The month token `M` is intentionally excluded, so a
 * date-only format such as `yyyy-MM-dd` does not match. Used by
 * {@link dateColumnType} to decide between a SQL `date` column and a
 * datetime/timestamp column.
 * @const DATE_TIME_TOKEN
 * @type {RegExp}
 * @memberOf module:for-typeorm
 * @private
 */
const DATE_TIME_TOKEN = /[HhmsS]/;

/**
 * @description Resolves the SQL column type implied by a decaf date format.
 * @summary A format carrying a time token (`H`/`h`/`m`/`s`/`S`, tested by
 * {@link DATE_TIME_TOKEN}) maps to TypeORM's `Date` design type, which
 * `normalizeType` renders as `timestamp without time zone` on Postgres. A
 * date-only format (for example `yyyy-MM-dd`) maps to SQL `date`. A missing
 * format also falls back to the `Date` design type, matching
 * decorator-validation's default `dd-MM-yyyy HH:mm:ss:S`, which carries time
 * tokens.
 * @param {string} [format] - The decaf date format to classify; omitting it
 * selects the decorator-validation default.
 * @returns {ColumnType} `"date"` for a date-only format, otherwise the `Date`
 * design type (datetime/timestamp).
 * @function dateColumnType
 * @memberOf module:for-typeorm
 * @private
 */
function dateColumnType(format?: string): ColumnType {
  if (format && !DATE_TIME_TOKEN.test(format)) return "date";
  return Date;
}

// The FK lives on the many-to-one/one-to-one owner, but decaf lets either side
// of the pair declare cascade intent. Upgrade the owner's FK actions to the
// union of both sides before TypeORM builds its metadata; never downgrade.
function reconcileRelationCascadeActions(): void {
  const relations = getMetadataArgsStorage().relations;
  const resolveTarget = (target: any): any => {
    if (typeof target !== "function") return target;
    if (target.name) return target;
    try {
      return target();
    } catch {
      return undefined;
    }
  };

  for (const relation of relations) {
    if (
      relation.relationType !== "many-to-one" &&
      relation.relationType !== "one-to-one"
    )
      continue;
    if (!relation.options) continue;

    const owner = relation.target;
    const referenced = resolveTarget(relation.type);
    if (!owner || !referenced) continue;

    const inverses = relations.filter((candidate) => {
      if (candidate === relation || !candidate.options) return false;
      if (
        candidate.relationType !== "one-to-many" &&
        candidate.relationType !== "one-to-one"
      )
        return false;
      if (candidate.target !== referenced) return false;
      return resolveTarget(candidate.type) === owner;
    });
    if (!inverses.length) continue;

    for (const inverse of inverses) {
      const inverseDelete = inverse.options.onDelete;
      const inverseUpdate = inverse.options.onUpdate;
      const deleteCascades =
        inverseDelete === "CASCADE" || inverseDelete === "SET NULL";
      if (deleteCascades && relation.options.onDelete !== "CASCADE")
        relation.options.onDelete = "SET NULL";
      if (inverseUpdate === "CASCADE" && relation.options.onUpdate !== "CASCADE")
        relation.options.onUpdate = "CASCADE";
    }
  }
}

/**
 * @description Marks a property to record the creating or updating user in TypeORM.
 * @summary Marks a property to record the creating or updating user in TypeORM.
 * @param {any} this - The this input.
 * @param {any} context - The context input.
 * @param {any} data - The data input.
 * @param {any} key - The key input.
 * @param {any} model - The model input.
 * @returns {any} The resulting value.
 */
export async function createdByOnTypeORMCreateUpdate<
  M extends Model,
  R extends TypeORMRepository<M>,
>(
  this: R,
  context: ContextOf<R>,
  data: any,
  key: keyof M,
  model: M
): Promise<void> {
  try {
    const user = context.get("user");
    model[key] = user as M[typeof key];
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (e: unknown) {
    throw new InternalError(
      "No User found in context. Please provide a user in the context"
    );
  }
}

/**
 * @description Adapter for TypeORM-backed persistence operations.
 * @summary Implements the Decaf.ts Adapter over a TypeORM DataSource, providing CRUD operations, query/statement factories, sequence management, error parsing, and decoration helpers.
 * @template Y The native configuration type (TypeORM DataSourceOptions).
 * @template F The repository flags type.
 * @template C The context type.
 * @param {TypeORMAdapterOptions} scope The adapter options: a TypeORM `DataSourceOptions` extended with the optional `sessionBinding` resolver.
 * @param {string} flavour The flavour of the adapter.
 * @param {string} [alias] Optional alias for the adapter.
 * @class TypeORMAdapter
 * @example
 * const adapter = new TypeORMAdapter({ type: 'postgres', /* ... *\/ });
 * await adapter.initialize();
 * const repo = new (adapter.repository<User>())(adapter, User);
 * const created = await repo.create(new User({ name: 'Alice' }));
 *
 * @mermaid
 * sequenceDiagram
 *   participant App
 *   participant Adapter as TypeORMAdapter
 *   participant Repo as TypeORMRepository
 *   participant DS as TypeORM DataSource
 *
 *   App->>Adapter: new TypeORMAdapter(opts)
 *   Adapter->>DS: initialize()
 *   App->>Adapter: repository()
 *   Adapter-->>App: TypeORMRepository
 *   App->>Repo: create(model)
 *   Repo->>Adapter: prepare/create/revert
 *   Adapter-->>Repo: Model
 *   Repo-->>App: Model
 */
export class TypeORMAdapter extends Adapter<
  DataSourceOptions,
  DataSource,
  TypeORMQuery,
  TypeORMContext
> {
  readonly driver: TypeORMDriver;

  private readonly _sessionBinding?: TypeORMContextSessionBinding;

  override getClient(): DataSource {
    reconcileRelationCascadeActions();
    const models = Adapter.models(this.alias);
    const entities = models.map(Metadata.constr);
    return new DataSource(
      Object.assign({}, this.config, { entities: entities })
    );
  }

  constructor(options: TypeORMAdapterOptions, alias?: string) {
    const { sessionBinding, ...dataSourceOptions } = options;
    super(dataSourceOptions as DataSourceOptions, TypeORMFlavour, alias);
    this._sessionBinding = sessionBinding;
    this.driver = detectTypeORMDriver(dataSourceOptions);
  }

  /**
   * @description Resolves the session settings to bind for a context
   * @summary Runs the configured {@link TypeORMContextSessionBinding} against
   * the given context and normalizes the result into string values: strings
   * are trimmed (empty ones dropped), numbers and booleans are stringified,
   * and empty setting names are skipped. Returns `undefined` when no binding
   * is configured, the binding returns nothing, every entry is dropped, or
   * the binding throws - a throw is swallowed with a warning and never
   * propagated, so a misbehaving binding cannot fail the transaction start.
   * @param {TypeORMContext} [context] - The request context, forwarded to the binding.
   * @returns {Record<string, string> | undefined} The normalized settings, or `undefined` when nothing should be bound.
   */
  sessionSettingsForContext(
    context?: TypeORMContext
  ): Record<string, string> | undefined {
    if (!this._sessionBinding) return undefined;
    let candidate: TypeORMSessionSettings | undefined | void;
    try {
      candidate = this._sessionBinding(context);
    } catch {
      this.log.warn(
        "Could not resolve session binding settings; leaving them unbound"
      );
      return undefined;
    }
    if (!candidate || typeof candidate !== "object") return undefined;
    const settings: Record<string, string> = {};
    for (const [name, value] of Object.entries(candidate)) {
      if (!name) continue;
      if (typeof value === "string") {
        const normalized = value.trim();
        if (normalized) settings[name] = normalized;
      } else if (typeof value === "number" || typeof value === "boolean") {
        settings[name] = String(value);
      }
    }
    return Object.keys(settings).length ? settings : undefined;
  }

  override async shutdown(): Promise<void> {
    await super.shutdown();
    if (this._client) {
      await this._client.destroy();
    }
  }

  override transactionLock(...args: any[]): TypeORMContextLock<this> {
    return new TypeORMContextLock(this, ...args);
  }

  /**
   * @description Resolves the repository to use for a given model, honoring an active transaction
   * @summary When a `TypeORMContextLock` is active on the context (populated by `@transactional()`),
   * CRUD operations must run against its transactional `EntityManager` so they participate in the
   * same Postgres transaction. Otherwise, falls back to the DataSource's default (pooled) connection.
   */
  private getRepository<M extends Model>(
    m: Constructor<M>,
    ctx?: TypeORMContext
  ): Rep<M> {
    const lock = ctx?.getOrUndefined("transactionLock") as
      | TypeORMContextLock
      | undefined;
    const manager = lock instanceof TypeORMContextLock ? lock.manager() : undefined;
    return manager ? manager.getRepository(m) : this.client.getRepository(m);
  }

  protected override async flags<M extends Model>(
    operation: OperationKeys,
    model: Constructor<M>,
    flags: Partial<TypeORMFlags>
  ): Promise<TypeORMFlags> {
    return super.flags(
      operation,
      model,
      Object.assign(
        {
          user: (this.config as PostgresDataSourceOptions).username,
        },
        flags
      )
    );
  }

  @final()
  protected override Dispatch(): TypeORMDispatch {
    return new TypeORMDispatch();
  }

  @final()
  override repository<
    R extends Repository<
      any,
      Adapter<DataSourceOptions, DataSource, TypeORMQuery, TypeORMContext>
    >,
  >(): Constructor<R> {
    return TypeORMRepository as unknown as Constructor<R>;
  }
  /**
   * @description Creates a new Postgres statement for querying
   * @summary Factory method that creates a new PostgresStatement instance for building queries
   * @template M - The model type
   * @return {TypeORMStatement<M, any>} A new PostgresStatement instance
   */
  @final()
  Statement<M extends Model>(
    overrides?: Partial<AdapterFlags>
  ): TypeORMStatement<M, any> {
    return new TypeORMStatement(this, overrides);
  }

  override Paginator<M extends Model>(
    query: TypeORMQuery,
    size: number,
    clazz: Constructor<M>
  ): Paginator<M, any, TypeORMQuery> {
    return new TypeORMPaginator(this, query, size, clazz);
  }

  /**
   * @description Creates a new PostgreSQL sequence
   * @summary Factory method that creates a new PostgreSQLSequence instance for managing sequences
   * @param {SequenceOptions} options - The options for the sequence
   * @return {Promise<Sequence>} A promise that resolves to a new Sequence instance
   */
  @final()
  override async Sequence(options: SequenceOptions): Promise<Sequence> {
    return new TypeORMSequence(options, this);
  }

  /**
   * @description Initializes the adapter by creating indexes for all managed models
   * @summary Sets up the necessary database indexes for all models managed by this adapter
   * @return {Promise<void>} A promise that resolves when initialization is complete
   */
  override async initialize(
    ...args: MaybeContextualArg<TypeORMContext>
  ): Promise<void> {
    const { log } = (
      await this.logCtx(args, PersistenceKeys.INITIALIZATION, true)
    ).for(this.initialize);
    const ds = this.client;
    try {
      await ds.initialize();
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
    log.verbose(`${this.toString()} initialized`);
  }

  /**
   * @description Creates indexes for the given models
   * @summary Abstract method that must be implemented to create database indexes for the specified models
   * @template M - The model type
   * @param {...Constructor<M>} models - The model constructors to create indexes for
   * @return {Promise<void>} A promise that resolves when all indexes are created
   */
  @final()
  protected async index<M extends Model>(
    ...models: MaybeContextualArg<TypeORMContext, Constructor<M>[]>
  ): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { log, ctx } = (
      await this.logCtx(models, PersistenceKeys.INDEX, true)
    ).for(this.index);
    const indexes: TypeORMQuery[] = generateIndexes(
      models as ModelConstructor<M>[]
    );

    try {
      await this.client.query("BEGIN");

      for (const index of indexes) {
        await this.client.query(index.query, index.values);
      }

      await this.client.query("COMMIT");
    } catch (e: unknown) {
      await this.client.query("ROLLBACK");
      throw this.parseError(e as Error);
    }
  }

  /**
   * @description Executes a raw SQL query against the database
   * @summary Abstract method that must be implemented to execute raw SQL queries
   * @template R - The result type
   * @param {TypeORMQuery} q - The query to execute
   * @return {Promise<R>} A promise that resolves to the query result
   */
  override async raw<R, D extends boolean>(
    q: TypeORMQuery,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    docsOnly: D = true as D,
    ...args: ContextualArgs<TypeORMContext>
  ): Promise<RawResult<R, D>> {
    const { log } = this.logCtx(args, this.raw);
    try {
      if (!this.client.isInitialized) await this.client.initialize();
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
    try {
      const { query, values } = q;
      log.debug(
        `executing query: ${typeof query !== "string" ? (query as unknown as SelectQueryBuilder<any>).getSql() : query}`
      );
      const response = await this.client.query(query, values);
      return response as any;
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  /**
   * @description Normalizes scalar primary keys in list relations.
   * @summary TypeORM `save` only links relations when the value carries the
   * related model's primary key, so arrays of scalar pks (`oneToMany` /
   * `manyToMany`) are converted to `{ [pk]: value }` objects. Models and
   * already-shaped relation objects are left untouched.
   * @private
   */
  private normalizeListRelations<M extends Model>(
    m: Constructor<M>,
    model: Record<string, any>
  ): Record<string, any> {
    const relations = Model.relations(m);
    if (!Array.isArray(relations) || !relations.length) return model;

    let record: Record<string, any> = model;
    for (const key of relations) {
      const value = (model as Record<string, any>)[key];
      if (!Array.isArray(value) || !value.length) continue;
      if (!value.some((el) => el !== null && typeof el !== "object")) continue;

      const meta = Model.relations(
        m,
        key as keyof M
      ) as ExtendedRelationsMetadata;
      if (
        meta.key !== PersistenceKeys.ONE_TO_MANY &&
        meta.key !== PersistenceKeys.MANY_TO_MANY
      )
        continue;

      const related =
        typeof meta.class === "function" && !(meta.class as any).name
          ? (meta.class as any)()
          : (meta.class as Constructor<any>);
      const relPk = Model.pk(related) as string;

      if (record === model) record = { ...model };
      record[key] = value.map((el: any) =>
        el === null || typeof el === "object" ? el : { [relPk]: el }
      );
    }
    return record;
  }

  override prepare<M extends Model>(
    model: M,
    child = false,
    ctx: TypeORMContext
  ): PreparedModel {
    const prepared = super.prepare(model, ctx);

    prepared.record = Object.entries(prepared.record).reduce(
      (accum: Record<string, any>, [key, value]) => {
        if (key === PersistenceKeys.METADATA || this.isReserved(key))
          return accum;
        if (value === undefined) {
          return accum;
        }

        if (value instanceof Date) {
          value = new Date(value.getTime());
        } else if (Model.isModel(value)) {
          value = this.prepare(value, true, ctx).record;
        } else {
          switch (typeof value) {
            case "string":
              value = `${value}`;
              break;
            default:
            //do nothing;
          }
        }
        accum[key] = value;
        return accum;
      },
      {}
    );
    const constr: Constructor<any> | undefined = Model.get(
      model.constructor.name
    );
    if (!constr)
      throw new InternalError(
        `Model ${model.constructor.name} not found in registry`
      );
    const result = child
      ? new (Metadata.constr(constr as any))()
      : new constr();
    if (child)
      Object.defineProperty(result, "constructor", {
        configurable: false,
        enumerable: false,
        value: Metadata,
        writable: false,
      });
    Object.entries(prepared.record).forEach(
      ([key, val]) => (result[key as keyof typeof result] = val)
    );
    prepared.record = result;
    return prepared;
  }

  override revert<M extends Model>(
    obj: Record<string, any>,
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    transient: Record<string, any> | undefined,
    ...args: ContextualArgs<TypeORMContext>
  ): M {
    const { log } = this.logCtx(args, this.revert);
    if (transient) {
      log.verbose(
        `re-adding transient properties: ${Object.keys(transient).join(", ")}`
      );
      Object.entries(transient).forEach(([key, val]) => {
        // A transient property that is also a column is never written, so
        // the row returns it as NULL: only a stored value is a conflict.
        const stored = obj[key as keyof typeof obj];
        if (key in obj && stored !== undefined && stored !== null)
          throw new InternalError(
            `Transient property ${key} already exists on model ${typeof clazz === "string" ? clazz : clazz.name}. should be impossible`
          );
        (obj as M)[key as keyof M] = val;
      });
    }

    return new (clazz as Constructor<M>)(
      // DB NULL for a column means "not set": models read it back as
      // `undefined`, like a property that was never set (the same
      // normalization as core's `Adapter.revert`). Only top-level values;
      // nulls inside serialized values are data and stay.
      Object.entries(obj).reduce(
        (accum: Record<string, any>, [key, val]) => {
          accum[key] = val === null ? undefined : val;
          return accum;
        },
        {}
      )
    );
  }

  /**
   * @description Creates a new record in the database
   * @summary Abstract method that must be implemented to create a new record
   * @param {string} tableName - The name of the table
   * @param {string|number} id - The ID of the record
   * @param {Record<string, any>} model - The model to create
   * @param {...any[]} args - Additional arguments
   * @return {Promise<Record<string, any>>} A promise that resolves to the created record
   */
  override async create<M extends Model>(
    m: Constructor<M>,
    id: PrimaryKeyType,
    model: Record<string, any>,
    ...args: ContextualArgs<TypeORMContext>
  ): Promise<Record<string, any>> {
    const { ctx } = this.logCtx(args, this.create);
    const repo: Rep<M> = this.getRepository(m, ctx);
    if (typeof id !== "undefined") {
      const pk = Model.pk(m) as string;
      const existing = await repo.findOne({
        where: {
          [pk]: id as string,
        } as any,
      });
      if (existing) {
        throw new ConflictError(
          `Record already exists in table ${Model.tableName(m)} with id: ${id}`
        );
      }
    }
    try {
      return await repo.save(this.normalizeListRelations(m, model) as any);
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  /**
   * @description Reads a record from the database
   * @summary Abstract method that must be implemented to read a record
   * @param {string} tableName - The name of the table
   * @param {string|number} id - The ID of the record
   * @param {string} pk - primary key colum
   * @return {Promise<Record<string, any>>} A promise that resolves to the read record
   */
  override async read<M extends Model>(
    m: Constructor<M>,
    id: PrimaryKeyType,
    ...args: ContextualArgs<TypeORMContext>
  ): Promise<Record<string, any>> {
    const { ctx } = this.logCtx(args, this.read);
    let result: any;
    try {
      const repo = this.getRepository(m, ctx);
      const { nonEager, relations } = splitEagerRelations(m);
      const relationOptions = relations.reduce<Record<string, any>>((options, path) => {
        const parts = path.split(".");
        let current = options;
        parts.forEach((part, index) => {
          const isLeaf = index === parts.length - 1;
          if (isLeaf) {
            if (!current[part] || typeof current[part] !== "object")
              current[part] = true;
          } else {
            if (!current[part] || typeof current[part] !== "object")
              current[part] = {};
            current = current[part];
          }
        });
        return options;
      }, {});
      const pk = Model.pk(m) as string;
      const q: FindOneOptions = {
        where: {
          [pk]: id,
        },
        relations: relationOptions,
        loadRelationIds: {
          relations: nonEager,
        },
      };
      result = (await repo.findOneOrFail(q)) as Record<string, any>;
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
    return result;
  }

  /**
   * @description Updates a record in the database
   * @summary Abstract method that must be implemented to update a record
   * @param {string} tableName - The name of the table
   * @param {string|number} id - The ID of the record
   * @param {Record<string, any>} model - The model to update
   * @param {string} pk - Additional arguments
   * @return A promise that resolves to the updated record
   */
  override async update<M extends Model>(
    m: Constructor<M>,
    id: string | number,
    model: Record<string, any>,
    ...args: ContextualArgs<TypeORMContext>
  ): Promise<Record<string, any>> {
    const { ctx } = this.logCtx(args, this.update);
    await this.read(m, id, ctx);
    try {
      const repo = this.getRepository(m, ctx);
      return repo.save(this.normalizeListRelations(m, model) as any);
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  /**
   * @description Deletes a record from the database
   * @summary Loads the model by primary key and removes it through TypeORM's
   * entity-aware `repository.remove()`. Because `remove()` clears the primary
   * key on the instance it receives, removal runs on a prototype-preserving
   * shallow copy so the returned model keeps its original primary key and
   * fields. Nested relation objects are shared by reference with the copy.
   * @template M - The model type.
   * @param {Constructor<M>} m - The model constructor identifying the table and metadata.
   * @param {PrimaryKeyType} id - The primary key of the record to delete.
   * @param {...any[]} args - Optional contextual arguments used to resolve the TypeORM context.
   * @returns {Promise<Record<string, any>>} A promise that resolves to the untouched model (including its primary key).
   * @throws {BaseError} If reading or removing the record fails, the error is converted through `parseError`.
   */
  override async delete<M extends Model>(
    m: Constructor<M>,
    id: PrimaryKeyType,
    ...args: ContextualArgs<TypeORMContext>
  ): Promise<Record<string, any>> {
    const { ctx } = this.logCtx(args, this.delete);
    const model = await this.read(m, id, ctx);
    try {
      const repo = this.getRepository(m, ctx);
      // TypeORM's remove() clears the primary key on the instance it removes,
      // so delete a shallow copy and return the untouched model. Nested
      // relation objects are still shared by reference.
      const copy = Object.assign(
        Object.create(Object.getPrototypeOf(model)),
        model
      );
      await repo.remove(copy as any);
      return model;
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  // Bulk operations batch their writes inside one adapter transaction when the
  // context has no active transaction lock (Option A), or join the caller's
  // @transactional lock when one is already present. Rollback is all-or-nothing
  // for the statements they issue.
  private async runInBulkTransaction<R>(
    ctx: TypeORMContext,
    operation: () => Promise<R>
  ): Promise<R> {
    const existing = ctx.getOrUndefined("transactionLock") as
      | ContextLock
      | undefined;
    if (existing) return operation();
    const lock: ContextLock = this.transactionLock();
    await lock.begin(ctx);
    lock.depth = 1;
    ctx.cache.put("transactionLock", lock);
    try {
      const result = await operation();
      lock.depth = 0;
      await lock.commit(ctx);
      return result;
    } catch (e: unknown) {
      lock.depth = 0;
      try {
        await lock.rollback(e as Error, ctx);
      } catch (rollbackError: unknown) {
        this.log
          .for(this.updateAll)
          .error(
            "Failed to rollback bulk transaction",
            rollbackError as Error
          );
      }
      throw e;
    } finally {
      ctx.cache.remove("transactionLock");
    }
  }

  private bulkChunkSize(ctx: TypeORMContext): number {
    const configured = ctx.getOrUndefined("bulkChunkSize");
    return typeof configured === "number" &&
      Number.isFinite(configured) &&
      configured > 0
      ? Math.floor(configured)
      : 500;
  }

  private chunkItems<T>(items: T[], size: number): T[][] {
    if (!items.length) return [];
    const chunks: T[][] = [];
    for (let i = 0; i < items.length; i += size)
      chunks.push(items.slice(i, i + size));
    return chunks;
  }

  private pkKey(value: any): string {
    return String(value);
  }

  private resolvePkValue<M extends Model>(
    clazz: Constructor<M>,
    record: Record<string, any> | undefined,
    fallback?: any
  ): any {
    const pk = Model.pk(clazz) as string;
    if (record && typeof record === "object") {
      const direct = (record as Record<string, any>)[pk];
      if (typeof direct !== "undefined" && direct !== null) return direct;
      let columnName: string | undefined;
      try {
        columnName = Model.columnName(clazz, pk as any);
      } catch {
        columnName = undefined;
      }
      if (columnName && columnName !== pk) {
        const mapped = (record as Record<string, any>)[columnName];
        if (typeof mapped !== "undefined" && mapped !== null) return mapped;
      }
    }
    return fallback;
  }

  private toEntityRecord(
    metadata: EntityMetadata,
    record: Record<string, any>
  ): Record<string, any> {
    const out: Record<string, any> = {};
    for (const [key, value] of Object.entries(record ?? {})) {
      if (key === PersistenceKeys.METADATA || typeof value === "undefined")
        continue;
      const column =
        metadata.columns.find(
          (c) => c.propertyName === key && !c.isVirtual
        ) ??
        metadata.columns.find(
          (c) => c.databaseName === key && !c.isVirtual
        );
      if (!column) continue;
      out[column.propertyName] = value;
    }
    return out;
  }

  private buildUpsertRow(
    metadata: EntityMetadata,
    pkValue: any,
    mapped: Record<string, any>,
    existing: Record<string, any> | undefined
  ): Record<string, any> {
    const row: Record<string, any> = {};
    for (const column of metadata.columns) {
      if (column.isVirtual) continue;
      const prop = column.propertyName;
      if (!prop) continue;
      const generated =
        (column as any).isGenerated || (column as any).generatedType;
      if (!column.isPrimary && generated) continue;
      if (!column.isPrimary && (column as any).isInsert === false) continue;
      let value: any;
      if (column.isPrimary) {
        value =
          mapped[prop] ?? (existing ? existing[prop] : undefined) ?? pkValue;
      } else if (Object.prototype.hasOwnProperty.call(mapped, prop)) {
        value = mapped[prop];
      } else if (existing) {
        value = existing[prop];
        if (
          typeof value === "undefined" &&
          typeof (column as any).getEntityValue === "function"
        ) {
          try {
            value = (column as any).getEntityValue(existing);
          } catch {
            value = undefined;
          }
        }
      }
      if (typeof value !== "undefined") row[prop] = value;
    }
    return row;
  }

  private requiresSerialUpdate(
    metadata: EntityMetadata,
    pkValues: any[]
  ): boolean {
    if (metadata.primaryColumns.length !== 1) return true;
    // Generated/increment primary keys are omitted from the INSERT branch by
    // TypeORM's InsertQueryBuilder on some drivers (notably Postgres), so the
    // upsert conflict target never matches and a duplicate row is inserted.
    if (
      metadata.primaryColumns.some(
        (column) => column.isGenerated || column.generationStrategy === "increment"
      )
    )
      return true;
    // Relation-bearing models keep the entity-aware save path so cascades,
    // join columns and relation normalization are unchanged.
    if (metadata.relations.length > 0) return true;
    const seen = new Set<string>();
    for (const pk of pkValues) {
      const key = this.pkKey(pk);
      if (seen.has(key)) return true;
      seen.add(key);
    }
    const driver = metadata.dataSource.driver;
    const supported = driver.supportedUpsertTypes ?? [];
    if (
      !supported.includes("on-conflict-do-update") &&
      !supported.includes("on-duplicate-key-update")
    )
      return true;
    const driverType = metadata.dataSource.options.type;
    const mysqlFamily =
      driverType === "mysql" ||
      driverType === "mariadb" ||
      driverType === "aurora-mysql";
    if (mysqlFamily) {
      // MySQL's ON DUPLICATE KEY UPDATE also fires on secondary unique keys;
      // fall back to per-row updates so a unique conflict stays an error.
      const hasSecondaryUnique =
        metadata.uniques.some((unique) =>
          unique.columns.some((column) => !column.isPrimary)
        ) ||
        metadata.indices.some(
          (index) =>
            index.isUnique &&
            index.columns.some((column) => !column.isPrimary)
        );
      if (hasSecondaryUnique) return true;
    }
    return false;
  }

  private async readOrdered<M extends Model>(
    clazz: Constructor<M>,
    keys: any[],
    ctx: TypeORMContext,
    chunkSize: number
  ): Promise<Record<string, any>[]> {
    const pk = Model.pk(clazz) as string;
    const tableLabel = Model.tableName(clazz);
    const records: Record<string, any>[] = [];
    for (const chunk of this.chunkItems(keys, chunkSize)) {
      const chunkRecords = await this.readAll(clazz, chunk, ctx);
      records.push(...chunkRecords);
    }
    const byKey = new Map<string, Record<string, any>>();
    for (const record of records) {
      const key = record?.[pk];
      if (typeof key !== "undefined" && key !== null)
        byKey.set(this.pkKey(key), record);
    }
    return keys.map((key) => {
      const record = byKey.get(this.pkKey(key));
      if (!record)
        throw new NotFoundError(
          `Record ${key} not found in table ${tableLabel}`
        );
      return record;
    });
  }

  override async createAll<M extends Model>(
    m: Constructor<M>,
    id: PrimaryKeyType[],
    model: Record<string, any>[],
    ...args: ContextualArgs<TypeORMContext>
  ): Promise<Record<string, any>[]> {
    if (!id || !model)
      throw new ValidationError("Ids and models cannot be null or undefined");
    if (id.length !== model.length)
      throw new ValidationError("Ids and models must have the same length");
    if (!model.length) return [];
    const { ctx, log } = this.logCtx(args, this.createAll);
    const tableLabel = Model.tableName(m);
    log.debug(`Creating ${id.length} entries ${tableLabel} table`);

    try {
      return await this.runInBulkTransaction(ctx, async () => {
        const repo = this.getRepository(m, ctx);
        const metadata = repo.metadata;
        const pkProp = Model.pk(m) as string;
        const pkDbName = metadata.primaryColumns[0]?.databaseName ?? pkProp;
        const chunkSize = this.bulkChunkSize(ctx);
        const requestedIds: any[] = [];
        let offset = 0;
        for (const chunk of this.chunkItems(model, chunkSize)) {
          const result: InsertResult = await repo.insert(chunk as any);
          const identifiers = result?.identifiers ?? [];
          for (let i = 0; i < chunk.length; i++) {
            const record = chunk[i] as Record<string, any>;
            const provided = this.resolvePkValue(m, record, id[offset + i]);
            const identifier = identifiers[i] as
              | Record<string, any>
              | undefined;
            const generated =
              identifier && typeof identifier === "object"
                ? identifier[pkProp] ??
                  identifier[pkDbName] ??
                  Object.values(identifier)[0]
                : identifier;
            const pkValue = provided ?? generated;
            if (typeof pkValue === "undefined" || pkValue === null)
              throw new InternalError(
                `Unable to resolve primary key for record in position ${offset + i} in table ${tableLabel}`
              );
            requestedIds.push(pkValue);
          }
          offset += chunk.length;
        }
        return this.readOrdered(m, requestedIds, ctx, chunkSize);
      });
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  override async readAll<M extends Model>(
    m: Constructor<M>,
    id: PrimaryKeyType[],

    ...args: ContextualArgs<TypeORMContext>
  ): Promise<Record<string, any>[]> {
    if (!id.length) return [];
    const { ctx, log } = this.logCtx(args, this.readAll);
    const tableLabel = Model.tableName(m);
    log.debug(`Reading ${id.length} entries ${tableLabel} table`);

    try {
      const pk = Model.pk(m) as string;
      const repo = this.getRepository(m, ctx);
      return repo.findBy({ [pk]: In(id) } as any);
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  override async updateAll<M extends Model>(
    clazz: Constructor<M>,
    ids: PrimaryKeyType[],
    model: Record<string, any>[],
    ...args: ContextualArgs<TypeORMContext>
  ): Promise<Record<string, any>[]> {
    if (!model || !model.length) {
      if (ids && ids.length)
        throw new InternalError("Ids and models must have the same length");
      return [];
    }
    if (!ids || ids.length !== model.length)
      throw new InternalError("Ids and models must have the same length");
    const { log, ctx, ctxArgs } = this.logCtx(args, this.updateAll);
    const tableLabel = Model.tableName(clazz);
    log.debug(`Updating ${ids.length} entries ${tableLabel} table`);
    const pkProp = Model.pk(clazz) as string;
    const pkValues = model.map((record, i) =>
      this.resolvePkValue(clazz, record, ids[i])
    );
    if (pkValues.some((value) => typeof value === "undefined" || value === null))
      throw new InternalError("missing id on update operation");
    try {
      return await this.runInBulkTransaction(ctx, async () => {
        const repo = this.getRepository(clazz, ctx);
        const metadata = repo.metadata;
        const chunkSize = this.bulkChunkSize(ctx);
        const serial = async () => {
          const result: Record<string, any>[] = [];
          for (let i = 0; i < model.length; i++)
            result.push(
              await this.update(clazz, pkValues[i], model[i], ...ctxArgs)
            );
          return result;
        };
        if (this.requiresSerialUpdate(metadata, pkValues)) return serial();
        // Load the stored rows inside the transaction: they both prove each
        // target exists (updateAll never inserts missing records) and carry
        // untouched columns into the upsert insert branch.
        const existingRows: Record<string, any>[] = [];
        for (const chunk of this.chunkItems(pkValues, chunkSize)) {
          const rows = await repo.findBy({
            [pkProp]: In(chunk),
          } as any);
          existingRows.push(...(rows as any[]));
        }
        const existingByKey = new Map<string, Record<string, any>>();
        for (const row of existingRows) {
          const pk = this.resolvePkValue(clazz, row, undefined);
          if (typeof pk !== "undefined" && pk !== null)
            existingByKey.set(this.pkKey(pk), row);
        }
        for (const pk of pkValues) {
          if (!existingByKey.has(this.pkKey(pk)))
            throw new NotFoundError(
              `Record ${pk} not found in table ${tableLabel}`
            );
        }
        const versionColumn = metadata.versionColumn;
        const updateDateColumn = metadata.updateDateColumn;
        const batchTimestamp = new Date();
        const rows = model.map((record, i) => {
          const mapped = this.toEntityRecord(metadata, record);
          const existing = existingByKey.get(this.pkKey(pkValues[i]));
          const row = this.buildUpsertRow(
            metadata,
            pkValues[i],
            mapped,
            existing
          );
          // TypeORM applies UpdateDateColumn and VersionColumn updates inside
          // UpdateQueryBuilder when the entity is saved. The batched upsert
          // must reproduce that behaviour because it bypasses the save path.
          if (updateDateColumn?.propertyName) {
            const prop = updateDateColumn.propertyName;
            const mappedValue = mapped[prop];
            const existingValue = existing?.[prop];
            const changed =
              typeof mappedValue !== "undefined" &&
              (typeof existingValue === "undefined" ||
                (mappedValue instanceof Date && existingValue instanceof Date
                  ? mappedValue.getTime() !== existingValue.getTime()
                  : mappedValue !== existingValue));
            if (!changed) row[prop] = batchTimestamp;
          }
          if (versionColumn?.propertyName) {
            const prop = versionColumn.propertyName;
            const mappedValue = mapped[prop];
            const existingValue = existing?.[prop];
            const changed =
              typeof mappedValue !== "undefined" &&
              typeof existingValue !== "undefined" &&
              mappedValue !== existingValue;
            if (!changed) {
              const current =
                typeof existingValue === "number"
                  ? existingValue
                  : typeof mappedValue === "number"
                    ? mappedValue - 1
                    : 0;
              row[prop] = current + 1;
            }
          }
          return row;
        });
        const hasRequiredMissing = metadata.columns.some((column) => {
          if (column.isPrimary || column.isVirtual || column.isInsert === false)
            return false;
          if ((column as any).isGenerated || (column as any).generatedType)
            return false;
          if (
            column.isNullable ||
            column.default !== undefined ||
            column.isCreateDate ||
            column.isUpdateDate
          )
            return false;
          return rows.some(
            (row) => typeof row[column.propertyName] === "undefined"
          );
        });
        if (hasRequiredMissing) return serial();
        const rowKeys = new Set<string>();
        rows.forEach((row) =>
          Object.keys(row).forEach((key) => rowKeys.add(key))
        );
        const overwriteColumns = metadata.columns
          .filter(
            (column) =>
              !column.isPrimary &&
              !column.isVirtual &&
              column.isUpdate !== false &&
              !(column as any).isGenerated &&
              !column.generatedType &&
              rowKeys.has(column.propertyName)
          )
          .map((column) => column.databaseName);
        if (!overwriteColumns.length) return serial();
        const conflictColumns = metadata.primaryColumns.map(
          (column) => column.databaseName
        );
        for (const chunk of this.chunkItems(rows, chunkSize)) {
          const qb = repo.manager
            .createQueryBuilder()
            .insert()
            .into(clazz as any)
            .values(chunk as any);
          qb.orUpdate(overwriteColumns, conflictColumns);
          qb.callListeners(false);
          qb.updateEntity(false);
          await qb.execute();
        }
        if (this.observerHandler && this.observerHandler.count()) {
          for (let i = 0; i < model.length; i++)
            await this.updateObservers(
              clazz,
              OperationKeys.UPDATE,
              pkValues[i],
              model[i],
              ...ctxArgs
            );
        }
        return this.readOrdered(clazz, pkValues, ctx, chunkSize);
      });
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  /**
   * @description Deletes multiple records from the database
   * @summary Returns an empty array without touching the database when `ids`
   * is empty. Otherwise loads the matching models with `readAll()` and removes
   * them through TypeORM's entity-aware `repository.remove()`. Because
   * `remove()` clears the primary key on the instances it receives, removal
   * runs on prototype-preserving shallow copies so every returned model keeps
   * its original primary key and fields. Nested relation objects are shared by
   * reference with the copies. Only models found by `readAll()` are removed
   * and returned.
   * @template M - The model type.
   * @param {Constructor<M>} m - The model constructor identifying the table and metadata.
   * @param {PrimaryKeyType[]} ids - The primary keys of the records to delete.
   * @param {...any[]} args - Optional contextual arguments used to resolve the TypeORM context.
   * @returns {Promise<Array<Record<string, any>>>} A promise that resolves to the untouched models (including their primary keys).
   * @throws {BaseError} If reading or removing the records fails, the error is converted through `parseError`.
   */
  override async deleteAll<M extends Model>(
    m: Constructor<M>,
    ids: PrimaryKeyType[],
    ...args: ContextualArgs<TypeORMContext>
  ): Promise<Record<string, any>[]> {
    if (!ids.length) return [];
    const { ctx, ctxArgs, log } = this.logCtx(args, this.deleteAll);
    const tableLabel = Model.tableName(m);
    log.debug(`Deleting ${ids.length} entries from ${tableLabel} table`);
    try {
      return await this.runInBulkTransaction(ctx, async () => {
        const repo = this.getRepository(m, ctx);
        const models = await this.readAll(m, ids, ...ctxArgs);
        // TypeORM's remove() clears the primary key on the instances it removes,
        // so remove shallow copies and return the untouched models. Nested
        // relation objects are still shared by reference.
        const copies = models.map((model) =>
          Object.assign(Object.create(Object.getPrototypeOf(model)), model)
        );
        await repo.remove(copies as any);
        return models;
      });
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  /**
   * @description Parses an error and converts it to a BaseError
   * @summary Converts various error types to appropriate BaseError subtypes
   * @param {Error|string} err - The error to parse
   * @param {string} [reason] - Optional reason for the error
   * @return {BaseError} The parsed error as a BaseError
   */
  parseError<E extends BaseError>(err: Error | string, reason?: string): E {
    return TypeORMAdapter.parseError<E>(err, reason);
  }

  /**
   * @description Checks if an attribute is reserved
   * @summary Determines if an attribute name is reserved in PostgreSQL
   * @param {string} attr - The attribute name to check
   * @return {boolean} True if the attribute is reserved, false otherwise
   */
  protected override isReserved(attr: string): boolean {
    return !!attr.match(reservedAttributes);
  }

  /**
   * @description Static method to parse an error and convert it to a BaseError
   * @summary Converts various error types to appropriate BaseError subtypes based on PostgreSQL error codes and messages
   * @param {Error|string} err - The error to parse
   * @param {string} [reason] - Optional reason for the error
   * @return {BaseError} The parsed error as a BaseError
   * @mermaid
   * sequenceDiagram
   *   participant Caller
   *   participant parseError
   *   participant ErrorTypes
   *
   *   Caller->>parseError: err, reason
   *   Note over parseError: Check if err is already a BaseError
   *   alt err is BaseError
   *     parseError-->>Caller: return err
   *   else err is string
   *     Note over parseError: Extract code from string
   *     alt code matches "duplicate key|already exists"
   *       parseError->>ErrorTypes: new ConflictError(code)
   *       ErrorTypes-->>Caller: ConflictError
   *     else code matches "does not exist|not found"
   *       parseError->>ErrorTypes: new NotFoundError(code)
   *       ErrorTypes-->>Caller: NotFoundError
   *     end
   *   else err has code property
   *     Note over parseError: Extract code and reason
   *   else
   *     Note over parseError: Use err.message as code
   *   end
   *
   *   Note over parseError: Switch on PostgreSQL error code
   *   alt code is 23505 (unique_violation)
   *     parseError->>ErrorTypes: new ConflictError(reason)
   *     ErrorTypes-->>Caller: ConflictError
   *   else code is 23503 (foreign_key_violation)
   *     parseError->>ErrorTypes: new ConflictError(reason)
   *     ErrorTypes-->>Caller: ConflictError
   *   else code is 42P01 (undefined_table)
   *     parseError->>ErrorTypes: new NotFoundError(reason)
   *     ErrorTypes-->>Caller: NotFoundError
   *   else code is 42703 (undefined_column)
   *     parseError->>ErrorTypes: new NotFoundError(reason)
   *     ErrorTypes-->>Caller: NotFoundError
   *   else code is 42P07 (duplicate_table)
   *     parseError->>ErrorTypes: new ConflictError(reason)
   *     ErrorTypes-->>Caller: ConflictError
   *   else code is 42P16 (invalid_table_definition)
   *     parseError->>ErrorTypes: new IndexError(err)
   *     ErrorTypes-->>Caller: IndexError
   *   else code matches "ECONNREFUSED"
   *     parseError->>ErrorTypes: new ConnectionError(err)
   *     ErrorTypes-->>Caller: ConnectionError
   *   else
   *     parseError->>ErrorTypes: new InternalError(err)
   *     ErrorTypes-->>Caller: InternalError
   *   end
   */
  protected static parseError<E extends BaseError>(
    err: Error | string,
    reason?: string
  ): E {
    if (err instanceof BaseError) return err as any;
    const chain: any[] = [];
    let current: any = typeof err === "string" ? undefined : err;
    const seen = new Set<unknown>();
    while (current && typeof current === "object" && !seen.has(current)) {
      seen.add(current);
      chain.push(current);
      current = current.driverError ?? current.cause;
    }
    const rawMessage =
      typeof err === "string" ? err : (err as Error)?.message ?? `${err}`;
    const combined = [
      rawMessage,
      ...chain.map((node) => node?.message),
    ]
      .filter((value): value is string => typeof value === "string")
      .join(" | ");
    const driverCodes = new Set(
      [rawMessage, ...chain.flatMap((node) => [node?.code, node?.errno, node?.message])]
        .filter((value) => value !== undefined && value !== null)
        .map((value) => String(value))
    );
    const hasCode = (...codes: string[]) =>
      codes.some((value) => driverCodes.has(value));

    if (
      /duplicate key|duplicate entry|already exists|unique constraint/i.test(
        combined
      ) ||
      hasCode("23505", "ER_DUP_ENTRY", "1062", "19")
    )
      return new ConflictError(combined) as E;
    if (
      /does not exist|not found|Could not find|no such table|Unknown column/i.test(
        combined
      ) ||
      hasCode(
        "42P01",
        "42703",
        "ER_NO_SUCH_TABLE",
        "ER_BAD_FIELD_ERROR",
        "1146",
        "1054"
      )
    )
      return new NotFoundError(combined) as E;
    if (hasCode("23503", "ER_NO_REFERENCED_ROW_2", "ER_ROW_IS_REFERENCED_2", "1451", "1452"))
      return new ConflictError(reason ?? combined) as E;
    if (hasCode("42P07"))
      return new ConflictError(reason ?? combined) as E;
    if (hasCode("42P16")) return new IndexError(err) as E;
    if (/ECONNREFUSED/i.test(combined)) return new ConnectionError(err) as E;
    return new InternalError(err) as E;
  }

  static async connect(config: DataSourceOptions): Promise<DataSource> {
    const con = new DataSource(config);
    if (!con.isInitialized) await con.initialize();
    return con;
  }

  static async createDatabase(
    dataSource: DataSource,
    dbName: string
  ): Promise<void> {
    const log = Logging.for(this.createDatabase);
    log.verbose(`Creating database ${dbName}`);
    try {
      await dataSource.query(`CREATE DATABASE ${dbName}`);
      log.info(`Created database ${dbName}`);
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  static async createNotifyFunction(
    dataSource: DataSource,
    user: string
  ): Promise<void> {
    const log = Logging.for(this.createNotifyFunction);
    log.verbose(`Creating notify function`);
    try {
      await dataSource.query(
        `CREATE OR REPLACE FUNCTION notify_table_changes()
RETURNS trigger AS $$
BEGIN
    PERFORM pg_notify(
        'table_changes',
        json_build_object(
            'table', TG_TABLE_NAME,
            'action', TG_OP,
            'data', row_to_json(NEW),
            'old_data', row_to_json(OLD)
        )::text
    );
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
;`
      );
      await dataSource.query(
        `ALTER FUNCTION notify_table_changes() OWNER TO ${user};`
      );
      await dataSource.query(`
            GRANT EXECUTE ON FUNCTION notify_table_changes() TO public;
        `);
      log.info(`Created notify function`);
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  static async deleteDatabase(
    dataSource: DataSource,
    dbName: string,
    user?: string
  ): Promise<void> {
    try {
      if (user) await dataSource.query(`DROP OWNED BY ${user} CASCADE;`);
      await dataSource.query(`DROP DATABASE ${dbName}`);
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  static async createUser(
    dataSource: DataSource,
    dbName: string,
    user: string,
    password: string
  ): Promise<void> {
    try {
      await dataSource.query(`CREATE USER ${user} WITH PASSWORD '${password}'`);
      await dataSource.query(`GRANT CONNECT ON DATABASE ${dbName} TO ${user}`);

      await dataSource.query(`GRANT USAGE ON SCHEMA public TO ${user}`);
      await dataSource.query(`GRANT CREATE ON SCHEMA public TO ${user}`);
      await dataSource.query(
        `GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO ${user}`
      );
      await dataSource.query(
        `GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO ${user}`
      );
      await dataSource.query(
        `GRANT ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public TO ${user}`
      );
      await dataSource.query(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON TABLES TO ${user}`
      );
      await dataSource.query(
        `ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL PRIVILEGES ON SEQUENCES TO ${user}`
      );
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  static async deleteUser(
    client: DataSource,
    user: string,
    admin: string
  ): Promise<void> {
    try {
      await client.query(`REASSIGN OWNED BY ${user} TO ${admin}`);
      await client.query(
        `REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${user}`
      );
      await client.query(`REVOKE ALL ON SCHEMA public FROM ${user}`);
      await client.query(
        `REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM ${user}`
      );
      await client.query(
        `REVOKE ALL PRIVILEGES ON ALL FUNCTIONS IN SCHEMA public FROM ${user}`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${admin} IN SCHEMA public REVOKE ALL ON TABLES FROM ${user}`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${admin} IN SCHEMA public REVOKE ALL ON SEQUENCES FROM ${user};`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE ${admin} IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM ${user}`
      );
      await client.query(`DROP OWNED BY ${user} CASCADE`);
      await client.query(`DROP USER IF EXISTS "${user}"`);
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  // Historical hand-rolled DDL helpers: intentionally left in place but DEAD.
  // They were only reachable from the removed `createTable` path; schema
  // is generated by TypeORM from the decorator-registered `ColumnMetadataArgs`
  // (via `synchronize`/migrations) and per-driver type resolution happens in
  // TypeORM's own `normalizeType` (e.g. `Date` => `timestamp without time
  // zone` on Postgres, `datetime` on MySQL/SQLite, `datetime` on SQL Server).
  // Column typing for decaf models is derived from `Metadata.allowedTypes` in
  // `src/overrides/Column.ts`; nothing here is on that path.
  private static parseTypeToDriver(
    type: string,
    isPk: boolean,
    isFk = false,
    driver: TypeORMDriver
  ) {
    const baseType = type.toLowerCase();
    switch (driver) {
      case TypeORMDriver.POSTGRES:
        switch (baseType) {
          case "string":
            return isPk ? "TEXT PRIMARY KEY" : isFk ? "TEXT" : "VARCHAR";
          case "number":
            return isPk ? "SERIAL PRIMARY KEY" : "INTEGER";
          case "boolean":
            return "BOOLEAN";
          case "date":
            return "TIMESTAMP";
          case "bigint":
            return isPk ? "BIGINT PRIMARY KEY" : "BIGINT";
          default: {
            const m = Model.get(type);
            if (m) {
              const type = Metadata.type(m, Model.pk(m));
              return {
                model: m,
                pkType: type,
              };
            }
            throw new InternalError(`Unsupported type: ${type}`);
          }
        }
      case TypeORMDriver.MYSQL:
      case TypeORMDriver.MARIA:
        switch (baseType) {
          case "string":
            return isPk ? "VARCHAR(255) PRIMARY KEY" : "VARCHAR(255)";
          case "number":
            return isPk ? "INT PRIMARY KEY AUTO_INCREMENT" : "INT";
          case "boolean":
            return "TINYINT(1)";
          case "date":
            return "DATETIME";
          case "bigint":
            return isPk ? "BIGINT PRIMARY KEY" : "BIGINT";
          default: {
            const m = Model.get(type);
            if (m) {
              const type = Metadata.type(m, Model.pk(m));
              return {
                model: m,
                pkType: type,
              };
            }
            throw new InternalError(`Unsupported type: ${type}`);
          }
        }
      case TypeORMDriver.SQLITE:
        switch (baseType) {
          case "string":
            return isPk ? "TEXT PRIMARY KEY" : "TEXT";
          case "number":
            return isPk ? "INTEGER PRIMARY KEY AUTOINCREMENT" : "INTEGER";
          case "boolean":
            return "INTEGER";
          case "date":
            return "DATETIME";
          case "bigint":
            return isPk ? "INTEGER PRIMARY KEY AUTOINCREMENT" : "INTEGER";
          default: {
            const m = Model.get(type);
            if (m) {
              const type = Metadata.type(m, Model.pk(m));
              return {
                model: m,
                pkType: type,
              };
            }
            throw new InternalError(`Unsupported type: ${type}`);
          }
        }
      case TypeORMDriver.SQLSERVER:
        switch (baseType) {
          case "string":
            return isPk ? "NVARCHAR(255) PRIMARY KEY" : "NVARCHAR(255)";
          case "number":
            return isPk ? "INT PRIMARY KEY IDENTITY" : "INT";
          case "boolean":
            return "BIT";
          case "date":
            return "DATETIME2";
          case "bigint":
            return isPk ? "BIGINT PRIMARY KEY IDENTITY" : "BIGINT";
          default: {
            const m = Model.get(type);
            if (m) {
              const type = Metadata.type(m, Model.pk(m));
              return {
                model: m,
                pkType: type,
              };
            }
            throw new InternalError(`Unsupported type: ${type}`);
          }
        }
    }
  }

  private static parseValidationToDriver(
    prop: string,
    type: string,
    isPk: boolean,
    key: string,
    options: ValidatorOptions,
    driver: TypeORMDriver
  ) {
    switch (key) {
      case ValidationKeys.REQUIRED:
        return "NOT NULL";
      case ValidationKeys.MAX_LENGTH: {
        if (isPk || !options || type.toLowerCase() !== "string") {
          return "";
        }

        const maxLength = (options as MaxLengthValidatorOptions)[
          ValidationKeys.MAX_LENGTH
        ];
        switch (driver) {
          case TypeORMDriver.POSTGRES:
            return `(${maxLength})`;
          case TypeORMDriver.MYSQL:
          case TypeORMDriver.MARIA:
            return `(${maxLength})`;
          case TypeORMDriver.SQLITE:
            return `(${maxLength})`;
          case TypeORMDriver.SQLSERVER:
            return `(${maxLength})`;
        }
        break;
      }
      case ValidationKeys.MIN_LENGTH: {
        const minLength = (options as MinLengthValidatorOptions)[
          ValidationKeys.MIN_LENGTH
        ];
        switch (driver) {
          case TypeORMDriver.POSTGRES:
            return `CONSTRAINT ${prop}_min_length_check CHECK (LENGTH(${prop}) >= ${minLength})`;
          case TypeORMDriver.MYSQL:
          case TypeORMDriver.MARIA:
            return `CONSTRAINT ${prop}_min_length_check CHECK (LENGTH(${prop}) >= ${minLength})`;
          case TypeORMDriver.SQLITE:
            return `CONSTRAINT ${prop}_min_length_check CHECK (LENGTH(${prop}) >= ${minLength})`;
          case TypeORMDriver.SQLSERVER:
            return `CONSTRAINT ${prop}_min_length_check CHECK (LEN(${prop}) >= ${minLength})`;
        }
        break;
      }
      case ValidationKeys.PATTERN:
      case ValidationKeys.URL:
      case ValidationKeys.EMAIL: {
        const pattern = convertJsRegexToPostgres(
          (options as PatternValidatorOptions)[ValidationKeys.PATTERN] as string
        );
        switch (driver) {
          case TypeORMDriver.POSTGRES:
            return `CONSTRAINT ${prop}_pattern_check CHECK (${prop} ~ '${pattern}')`;
          case TypeORMDriver.MYSQL:
          case TypeORMDriver.MARIA:
            return `CONSTRAINT ${prop}_pattern_check CHECK (${prop} REGEXP '${pattern}')`;
          case TypeORMDriver.SQLITE:
            return `CONSTRAINT ${prop}_pattern_check CHECK (${prop} LIKE '${pattern}')`;
          case TypeORMDriver.SQLSERVER:
            return `CONSTRAINT ${prop}_pattern_check CHECK (${prop} LIKE '${pattern}')`;
        }
        break;
      }
      case ValidationKeys.TYPE:
      case ValidationKeys.DATE:
        return "";
      case ValidationKeys.MIN: {
        const min = (options as MinValidatorOptions)[ValidationKeys.MIN];
        switch (driver) {
          case TypeORMDriver.POSTGRES:
          case TypeORMDriver.MYSQL:
          case TypeORMDriver.MARIA:
          case TypeORMDriver.SQLITE:
            return `CONSTRAINT ${prop}_${key}_check CHECK (${prop} >= ${min})`;
          case TypeORMDriver.SQLSERVER:
            return `CONSTRAINT ${prop}_${key}_check CHECK (${prop} >= ${min})`;
        }
      }
      case ValidationKeys.MAX: {
        const max = (options as MaxValidatorOptions)[ValidationKeys.MAX];
        switch (driver) {
          case TypeORMDriver.POSTGRES:
          case TypeORMDriver.MYSQL:
          case TypeORMDriver.MARIA:
          case TypeORMDriver.SQLITE:
            return `CONSTRAINT ${prop}_${key}_check CHECK (${prop} <= ${max})`;
          case TypeORMDriver.SQLSERVER:
            return `CONSTRAINT ${prop}_${key}_check CHECK (${prop} <= ${max})`;
        }
        break;
      }
      case ValidationKeys.PASSWORD:
      default:
        throw new InternalError(`Unsupported type: ${key}`);
    }
  }

  private static parseRelationsToDriver(
    prop: string,
    clazz: Constructor<Model>,
    pk: string,
    key: PersistenceKeys,
    options: RelationsMetadata,
    driver: TypeORMDriver
  ) {
    const tableName = Model.tableName(clazz);
    const { cascade } = options;
    const cascadeStr = `${cascade.update ? " ON UPDATE CASCADE" : ""}${cascade.delete ? " ON DELETE CASCADE" : ""}`;
    switch (`relations${key}`) {
      case PersistenceKeys.ONE_TO_ONE:
        switch (driver) {
          case TypeORMDriver.POSTGRES:
          case TypeORMDriver.MYSQL:
          case TypeORMDriver.MARIA:
          case TypeORMDriver.SQLSERVER:
            return `FOREIGN KEY (${prop}) REFERENCES ${tableName}(${pk})${cascadeStr}`;
          case TypeORMDriver.SQLITE:
            return `FOREIGN KEY (${prop}) REFERENCES ${tableName}(${pk})${cascadeStr}`;
        }
      default:
        throw new InternalError(`Unsupported operation: ${key}`);
    }
  }

  static async getCurrentUser(client: DataSource): Promise<string> {
    const queryString = `SELECT CURRENT_USER;`;
    try {
      const result = await client.query(queryString);
      return result[0].current_user;
    } catch (e: unknown) {
      throw this.parseError(e as Error);
    }
  }

  static override decoration() {
    super.decoration();

    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.TABLE)
      .extend({
        decorator: function overrideTable(name?: string) {
          return function tableDecorator(target: any) {
            const ctor = Metadata.constr(target);
            const storage = getMetadataArgsStorage();
            const existing = storage.tables.find(
              (table) => table.target === ctor
            );
            if (existing) {
              if (name) {
                existing.name = name;
              }
              return target;
            }
            const tableName =
              name ||
              (() => {
                try {
                  return Model.tableName(ctor as Constructor<Model>);
                } catch {
                  return ctor?.name;
                }
              })();
            Entity(tableName)(ctor);
            return target;
          };
        },
      })
      .apply();

    // @pk() => @PrimaryGeneratedColumn() | @PrimaryColumn()
    function pkDec(options: SequenceOptions) {
      return function pkDec(original: any, propertyKey: any) {
        const ctor = Metadata.constr(original.constructor);
        const storage = getMetadataArgsStorage();
        if (!storage.tables.find((table) => table.target === ctor)) {
          const tableName =
            (() => {
              try {
                return Model.tableName(ctor as Constructor<Model>);
              } catch {
                return ctor?.name;
              }
            })() || ctor?.name;
          Entity(tableName)(ctor);
        }
        prop()(original, propertyKey);
        const decorators: any[] = [
          required(),
          readonly(),
          propMetadata(Metadata.key(DBKeys.ID, propertyKey), options),
          // Keep core sequence metadata in sync so helpers like Model.sequenceFor(...)
          // work for bulk operations (Repository.createAllPrefix).
          propMetadata(Metadata.key(PersistenceKeys.SEQUENCE, propertyKey), options),
        ];
        let type =
          options.type || Metadata.type(original.constructor, propertyKey);
        switch (type) {
          case String.name || String.name.toLowerCase():
          case String:
            options.generated =
              typeof options.generated === "undefined"
                ? false
                : options.generated;
            break;
          case Number.name || String.name.toLowerCase():
          case BigInt.name || BigInt.name.toLowerCase():
          case BigInt:
          case Number:
            options.generated =
              typeof options.generated === "undefined"
                ? true
                : options.generated;
            break;
          case "uuid":
          case "serial":
            // The database generates these by default; an explicit
            // `generated: false` leaves the key to decaf (e.g. `@uuid()`) or
            // the caller.
            options.generated =
              typeof options.generated === "undefined"
                ? true
                : options.generated;
            break;
          case !type:
            throw new InternalError(
              `Missing type information for property ${propertyKey} of ${original.name}`
            );
          default:
            throw new Error("Unsupported type");
        }
        if (typeof options.generated === "undefined") {
          options.generated = true;
        }

        if (options.generated) {
          const name =
            options.name || Model.sequenceName(original.constructor, "pk");
          const conf = {
            name: name,
          };
          if (options.type === "serial" || options.type === "uuid") {
            decorators.push(
              PrimaryGeneratedColumn(
                (options.type === "uuid" ? options.type : "identity") as "uuid",
                conf
              )
            );
          } else {
            decorators.push(PrimaryGeneratedColumn(conf));
          }
          decorators.push(noValidateOnCreate());
        } else {
          const typename =
            typeof type === "function" && (type as any)?.name
              ? (type as any).name
              : type;

          switch (typename) {
            case Number.name || Number.name.toLowerCase():
              type = "numeric";
              break;
            case "serial":
            case "uuid":
              break;
            case String.name || String.name.toLowerCase():
              type = "varchar";
              break;
            case BigInt.name || BigInt.name.toLowerCase():
              type = "bigint";
              break;
            default:
              throw new InternalError(`Unsupported type: ${type}`);
          }
          decorators.push(
            PrimaryColumn({
              type: type as ColumnType,
              unique: true,
            })
          );
        }

        if (options.generated) decorators.push(generated());
        // Core's `@pk` registers `pkOnCreate`; this override must too, so a
        // model re-flavoured with `uses(TypeORMFlavour)` (one defined before
        // this decoration, e.g. the core TaskEngine models) still finds the
        // handler's arguments. Under TypeORM it never generates the key: the
        // database does when `generated` is true, and otherwise decaf's other
        // decorators (`@uuid()`, `@composed()`, …) or the caller fill it
        // before the record reaches TypeORM — as core's handler does when
        // `generated` is false.
        decorators.push(
          onCreate(pkOnCreate, { ...options, generated: false } as SequenceOptions)
        );
        return apply(...decorators)(original, propertyKey);
      };
    }

    Decoration.flavouredAs(TypeORMFlavour)
      .for(DBKeys.ID)
      .define({
        decorator: pkDec,
      } as any)
      .apply();

    /** A column-adding decorator that skips `@transient` properties. */
    function unlessTransient(decorator: PropertyDecorator): PropertyDecorator {
      return function (obj: any, prop: any) {
        if (isTypeORMTransient(obj.constructor, prop)) return;
        return decorator(obj, prop);
      };
    }

    // @transient => no column (removes the column registrations made so far;
    // the column decorators applied after it skip the property)
    Decoration.flavouredAs(TypeORMFlavour)
      .for(DBKeys.TRANSIENT)
      .extend(function transient(obj: any, prop: any) {
        markTypeORMTransient(obj.constructor, prop);
      })
      .apply();

    // @readonly => @Column({ update: false })
    Decoration.flavouredAs(TypeORMFlavour)
      .for(DBKeys.READONLY)
      .extend(function readonly(obj: any, prop: any) {
        markTypeORMReadonly(obj.constructor, prop);
      })
      .apply();

    // @column("columnName") => @Column({name: "columnName"})
    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.COLUMN)
      .extend({
        decorator: function columm(name: string) {
          return function column(obj: any, prop: any) {
            // @transient: no column at all.
            if (isTypeORMTransient(obj.constructor, prop)) return;
            const opts: ColumnOptions = {};
            if (name) opts.name = name;
            // @readonly: never written after the insert.
            if (isTypeORMReadonly(obj.constructor, prop)) opts.update = false;
            let pk: string | undefined;
            try {
              pk = Model.pk(obj.constructor as Constructor<any>) as string;
              // eslint-disable-next-line @typescript-eslint/no-unused-vars
            } catch (e: unknown) {
              pk = undefined; // hasn't been defined yet. means this isn't it
            }
            if (pk !== prop) {
              opts.nullable = true;
            }
            return Column(opts)(obj, prop);
          };
        },
      })
      .apply();

    /**
     * @description Registers `@date(format)` as a persisted date column.
     * @summary Extends the `Date` validation flavour with a TypeORM column
     * registration whose SQL type is driven by the decaf format family, not by
     * the presence of `@column` (CTO decision on SAA-4041). A format carrying
     * a time token (`H`/`h`/`m`/`s`/`S`) maps to a datetime/timestamp column
     * (TypeORM design type `Date` => `timestamp without time zone` on
     * Postgres); a date-only format such as `yyyy-MM-dd` maps to SQL `date`;
     * and `@date()` with no format uses decorator-validation's default
     * `dd-MM-yyyy HH:mm:ss:S`, which carries time tokens and therefore yields
     * a timestamp. The explicit `@type(...)` override wins: only a property
     * whose inferred accepted type is the `Date` design type is re-typed here.
     * Registrations merge through {@link aggregateOrNewColumn}, so `@date()`
     * `+ @column()` yields exactly one column, and `@transient` / `@readonly`
     * are honoured exactly like the plain column path.
     * @memberOf module:for-typeorm
     * @private
     */
    Decoration.flavouredAs(TypeORMFlavour)
      .for(ValidationKeys.DATE)
      .extend({
        decorator: function dateColumn(format?: string) {
          return function dateColumn(obj: any, prop: any) {
            if (isTypeORMTransient(obj.constructor, prop)) return;
            const ctor = obj.constructor as Constructor<any>;
            let primaryType: unknown;
            try {
              primaryType = Metadata.allowedTypes(ctor, prop)[0];
            } catch {
              primaryType = undefined;
            }
            const storage = getMetadataArgsStorage();
            const existing = storage.columns.find(
              (c) => c.target === ctor && c.propertyName === prop
            );
            const opts: ColumnOptions = {};
            if (primaryType === Date) {
              // Format-driven: time tokens => datetime/timestamp; date-only
              // format => SQL `date`. Overrides a design-type `Date` column.
              opts.type = dateColumnType(format);
            } else if (!existing) {
              // `@date` alone: no column yet. Use the inferred accepted type
              // (design type such as `String`, or an explicit `@type(...)`).
              opts.type = primaryType as any;
            }
            // With an existing column and no `Date` design type, keep whatever
            // `@column` / `@type` already resolved (e.g. an explicit SQL type).
            if (isTypeORMReadonly(ctor, prop)) opts.update = false;
            let pk: string | undefined;
            try {
              pk = Model.pk(ctor) as string;
              // eslint-disable-next-line @typescript-eslint/no-unused-vars
            } catch (e: unknown) {
              pk = undefined;
            }
            if (pk !== prop) opts.nullable = true;
            aggregateOrNewColumn(
              ctor,
              prop,
              storage.columns,
              opts,
              "regular",
              storage.relations
            );
          };
        },
      })
      .apply();

    // @unique => @Column({unique: true})
    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.UNIQUE)
      .define(propMetadata(PersistenceKeys.UNIQUE, {}))
      .extend(unlessTransient(Column({ unique: true })))
      .apply();

    // @required => @Column({ nullable: false })
    const requiredKey = Validation.key(ValidationKeys.REQUIRED);
    Decoration.flavouredAs(TypeORMFlavour)
      .for(requiredKey)
      .extend(unlessTransient(Column({ nullable: false })))
      .apply();

    // @version => @VersionColumn()
    Decoration.flavouredAs(TypeORMFlavour)
      .for(DBKeys.VERSION)
      .define(type(Number), VersionColumn(), noValidateOnCreate())
      .apply();

    function ValidationUpdateKey(key: string) {
      return UpdateValidationKeys.REFLECT + key;
    }

    // @timestamp(op) => @CreateDateColumn() || @UpdateDateColumn()
    const timestampDecorationKey = DBKeys.TIMESTAMP;
    const timestampUpdateKey = ValidationUpdateKey(DBKeys.TIMESTAMP);

    function ts(operation: OperationKeys[], format: string) {
      const decorators: any[] = [
        date(format, DB_DEFAULT_ERROR_MESSAGES.TIMESTAMP.DATE),
        required(DB_DEFAULT_ERROR_MESSAGES.TIMESTAMP.REQUIRED),
        propMetadata(Validation.key(DBKeys.TIMESTAMP), {
          operation: operation,
          format: format,
        }),
        noValidateOnCreate(),
      ];
      if (operation.indexOf(OperationKeys.UPDATE) !== -1)
        decorators.push(
          propMetadata(timestampUpdateKey, {
            message: DB_DEFAULT_ERROR_MESSAGES.TIMESTAMP.INVALID,
          }),
          noValidateOnCreateUpdate()
        );
      else decorators.push(readonly());
      return apply(...decorators);
    }

    Decoration.flavouredAs(TypeORMFlavour)
      .for(timestampDecorationKey)
      .define({
        decorator: ts,
      } as any)
      .extend({
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        decorator: function timestamp(ops: OperationKeys[], format: string) {
          return function timestamp(obj: any, prop: any) {
            if (ops.indexOf(OperationKeys.UPDATE) !== -1)
              return UpdateDateColumn()(obj, prop);
            return CreateDateColumn()(obj, prop);
          };
        },
        // transform: (args: any[]) => {
        //   return args[0];
        // },
      })
      .apply();

    // @oneToOne(clazz) => @OneToOne(() => clazz)
    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.ONE_TO_ONE)
      .define({
        decorator: function oneToOne(
          clazz: Constructor<any> | (() => Constructor<any>),
          cascade: CascadeMetadata,
          populate: boolean,
          joinColumnOpts?: JoinColumnOptions,
          fk?: string
        ) {
          const metadata: RelationsMetadata = {
            class: clazz,
            cascade: cascade,
            populate: populate,
          };
          if (joinColumnOpts) metadata.joinTable = joinColumnOpts;
          if (fk) metadata.name = fk;
          const ormMeta: RelationOptions = {
            cascade:
              cascade.update === Cascade.CASCADE ||
              cascade.delete === Cascade.CASCADE,
            // The FK lives on this (owner) row. The framework's cascade
            // metadata deletes related rows itself (`oneToOneOnDelete` /
            // `cascadeDelete`); a DB-level ON DELETE CASCADE here would
            // delete the OWNER when the target is removed.
            onDelete:
              cascade.delete === Cascade.CASCADE ? "SET NULL" : "NO ACTION",
            onUpdate:
              cascade.update === Cascade.CASCADE ? "CASCADE" : "NO ACTION",
            nullable: true,
            eager: populate,
          };
          return apply(
            // The flavoured definition REPLACES the core relation decorator.
            // TypeORM persists relations natively (create/update/populate), so
            // the framework-level cascades are registered here: removed related
            // rows on update (`cascadeDelete`) and related rows on delete
            // (`oneToOneOnDelete`), both guarded by Cascade.CASCADE in core.
            prop(),
            relation(PersistenceKeys.ONE_TO_ONE, metadata),
            type([clazz, String, Number, BigInt]),
            onDelete(oneToOneOnDelete, metadata, { priority: 70 }),
            onUpdate(cascadeDelete, metadata, { priority: 80 }),
            propMetadata(PersistenceKeys.ONE_TO_ONE, metadata),
            OneToOne(
              () => {
                if (typeof clazz === "function" && !(clazz as any).name)
                  clazz = (clazz as any)();
                const constr = Metadata.constr(clazz as Constructor<any>);
                if (constr === clazz)
                  throw new InternalError(
                    "Original Model not found in constructor"
                  );
                return constr;
              },
              (model: any) => {
                if (typeof clazz === "function" && !(clazz as any).name)
                  clazz = (clazz as any)();
                const pk = Model.pk(clazz as Constructor<any>);
                return model[pk];
              },
              ormMeta
            ),
            JoinColumn(
              joinColumnOpts || metadata.name
                ? {
                    foreignKeyConstraintName: metadata.name,
                  }
                : (undefined as any)
            )
          );
        },
      } as any)
      .apply();

    // @oneToMany(clazz) => @OneToMany(() => clazz)
    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.ONE_TO_MANY)
      .define({
        decorator: function oneToMany(
          clazz: Constructor<any> | (() => Constructor<any>),
          cascade: CascadeMetadata,
          populate: boolean,
          joinTableOpts?: JoinTableOptions | JoinTableMultipleColumnsOptions,
          fk?: string
        ) {
          const meta: RelationsMetadata = {
            class: clazz,
            cascade: cascade,
            populate: populate,
          };
          if (joinTableOpts) meta.joinTable = joinTableOpts;
          if (fk) meta.name = fk;

          const decorators = [
            // See oneToOne above: TypeORM handles the relation natively; the
            // framework cascades of removed related rows on update and related
            // rows on delete are registered here.
            prop(),
            relation(PersistenceKeys.ONE_TO_MANY, meta),
            list(clazz),
            onDelete(oneToManyOnDelete, meta, { priority: 70 }),
            onUpdate(cascadeDelete, meta, { priority: 80 }),
            propMetadata(PersistenceKeys.ONE_TO_MANY, meta),
            function OneToManyWrapper(obj: any, prop: any): any {
              const ormMeta: RelationOptions = {
                cascade:
                  cascade.update === Cascade.CASCADE ||
                  cascade.delete === Cascade.CASCADE,
                onDelete:
                  cascade.delete === Cascade.CASCADE ? "CASCADE" : "NO ACTION",
                onUpdate:
                  cascade.update === Cascade.CASCADE ? "CASCADE" : "NO ACTION",
                nullable: true,
                eager: populate,
              };
              return OneToMany(
                () => {
                  if (typeof clazz === "function" && !(clazz as any).name)
                    clazz = (clazz as any)();
                  const constr = Metadata.constr(clazz as Constructor<any>);
                  if (constr === clazz)
                    throw new InternalError(
                      "Original Model not found in constructor"
                    );
                  return constr;
                },
                (model: any) => {
                  if (typeof clazz === "function" && !(clazz as any).name)
                    clazz = (clazz as any)();
                  const relations = Metadata.relations(
                    clazz as Constructor<any>
                  );
                  if (!relations)
                    throw new InternalError(
                      `No relations found on model ${clazz.name}`
                    );
                  const crossRelationKey = relations.find((r) => {
                    const meta: ExtendedRelationsMetadata = Model.relations(
                      clazz as any,
                      r as any
                    );
                    if (meta.key !== PersistenceKeys.MANY_TO_ONE) return false;
                    const c =
                      typeof meta.class === "function" &&
                      !(meta.class as any).name
                        ? (meta.class as any)()
                        : meta.class;
                    const ref = Metadata.constr(
                      obj.constructor as Constructor<any>
                    );
                    return c.name === ref.name;
                  });
                  if (!crossRelationKey)
                    throw new InternalError(
                      `Cross relation not found. Did you use @manyToOne on the ${clazz.name}?`
                    );
                  return model[crossRelationKey];
                },
                ormMeta
              )(obj, prop);
            },
          ];
          return apply(...decorators);
        },
      } as any)
      .apply();

    // @manyToOne(clazz) => @ManyToOne(() => clazz)
    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.MANY_TO_ONE)
      .define({
        decorator: function manyToOne(
          clazz: Constructor<any> | (() => Constructor<any>),
          cascade: CascadeMetadata,
          populate: boolean,
          joinTableOpts?: JoinTableOptions | JoinTableMultipleColumnsOptions,
          fk?: string
        ) {
          const metadata: RelationsMetadata = {
            class: clazz,
            cascade: cascade,
            populate: populate,
          };
          if (joinTableOpts) metadata.joinTable = joinTableOpts;
          if (fk) metadata.name = fk;
          const ormMeta: RelationOptions = {
            cascade:
              cascade.update === Cascade.CASCADE ||
              cascade.delete === Cascade.CASCADE,
            // The FK lives on this (owner) row: see oneToOne above.
            onDelete:
              cascade.delete === Cascade.CASCADE ? "SET NULL" : "NO ACTION",
            onUpdate:
              cascade.update === Cascade.CASCADE ? "CASCADE" : "NO ACTION",
            nullable: true,
            eager: populate,
          };
          return apply(
            relation(PersistenceKeys.MANY_TO_ONE, metadata),
            type([clazz, String, Number, BigInt]),
            propMetadata(PersistenceKeys.MANY_TO_ONE, metadata),
            function ManyToOneWrapper(obj: any, prop: any): any {
              return ManyToOne(
                () => {
                  if (typeof clazz === "function" && !(clazz as any).name)
                    clazz = (clazz as any)();
                  const constr = Metadata.constr(clazz as Constructor<any>);
                  if (constr === clazz)
                    throw new InternalError(
                      "Original Model not found in constructor"
                    );
                  return constr;
                },
                (model: any) => {
                  if (typeof clazz === "function" && !(clazz as any).name)
                    clazz = (clazz as any)();
                  const relations = Metadata.relations(clazz as Constructor);

                  let crossRelationKey = Model.pk(clazz);

                  if (!relations) return model[crossRelationKey];

                  crossRelationKey =
                    relations.find((r) => {
                      const meta: ExtendedRelationsMetadata = Model.relations(
                        clazz as any,
                        r as any
                      );
                      if (meta.key !== PersistenceKeys.ONE_TO_MANY)
                        return false;
                      const c =
                        typeof meta.class === "function" &&
                        !(meta.class as any).name
                          ? (meta.class as any)()
                          : meta.class;
                      const ref = Metadata.constr(
                        obj.constructor as Constructor<any>
                      );
                      return c.name === ref.name;
                    }) || crossRelationKey;
                  return model[crossRelationKey];
                },
                ormMeta
              )(obj, prop);
            }
          );
        },
      } as any)
      .apply();

    // @manyToMany(clazz) => @ManyToMany(() => clazz)
    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.MANY_TO_MANY)
      .define({
        decorator: function manyToMany(
          clazz: Constructor<any> | (() => Constructor<any>),
          cascade: CascadeMetadata,
          populate: boolean,
          joinTableOpts?: JoinTableOptions,
          fk?: string
        ) {
          const metadata: RelationsMetadata = {
            class: clazz,
            cascade: cascade,
            populate: populate,
          };
          if (joinTableOpts) metadata.joinTable = joinTableOpts;
          if (fk) metadata.name = fk;
          const ormMeta: RelationOptions = {
            cascade:
              cascade.update === Cascade.CASCADE ||
              cascade.delete === Cascade.CASCADE,
            onDelete:
              cascade.delete === Cascade.CASCADE ? "CASCADE" : "NO ACTION",
            onUpdate:
              cascade.update === Cascade.CASCADE ? "CASCADE" : "NO ACTION",
            nullable: true,
            eager: populate,
          };
          return apply(
            // See oneToOne above: TypeORM handles the relation natively; the
            // framework cascades of removed related rows on update and related
            // rows on delete are registered here.
            relation(PersistenceKeys.MANY_TO_MANY, metadata),
            list(clazz),
            onDelete(oneToManyOnDelete, metadata, { priority: 70 }),
            onUpdate(cascadeDelete, metadata, { priority: 80 }),
            propMetadata(PersistenceKeys.MANY_TO_MANY, metadata),
            ManyToMany(
              () => {
                if (typeof clazz === "function" && !(clazz as any).name)
                  clazz = (clazz as any)();
                const constr = Metadata.constr(clazz as Constructor<any>);
                if (constr === clazz)
                  throw new InternalError(
                    "Original Model not found in constructor"
                  );
                return constr;
              },
              (model: any) => {
                if (typeof clazz === "function" && !(clazz as any).name)
                  clazz = (clazz as any)();
                const pk = Model.pk(clazz);
                return model[pk];
              },
              ormMeta
            ),
            JoinTable(joinTableOpts as any)
          );
        },
      } as any)
      .apply();

    // @index() => @Index([prop, ...compositions]) on the entity
    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.INDEX)
      .extend({
        decorator: function index(
          directions?: OrderDirection[] | string[] | string,
          compositions?: string[] | string,
          name?: string
        ) {
          // Normalised once per call (core's @index overloads), never by
          // mutating the arguments the returned decorator closes over.
          let indexName: string | undefined = name;
          let composed: string[] | undefined;
          if (typeof directions === "string") {
            indexName = directions;
          } else if (typeof compositions === "string") {
            indexName = compositions;
          } else if (compositions && compositions.length) {
            composed = compositions as string[];
          } else if (
            directions &&
            directions.some(
              (d) =>
                ![OrderDirection.ASC, OrderDirection.DSC].includes(d as any)
            )
          ) {
            // `@index(["other"])`: compositions passed alone.
            composed = directions as string[];
          }
          return function index(obj: any, prop: any) {
            registerTypeORMIndex(
              obj.constructor,
              [prop, ...(composed ?? [])],
              indexName
            );
          };
        },
      })
      .apply();

    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.CREATED_BY)
      .define(
        onCreate(createdByOnTypeORMCreateUpdate, {}),
        required(),
        propMetadata(PersistenceKeys.CREATED_BY, {}),
        noValidateOnCreate()
      )
      .apply();

    Decoration.flavouredAs(TypeORMFlavour)
      .for(PersistenceKeys.UPDATED_BY)
      .define(
        onCreateUpdate(createdByOnTypeORMCreateUpdate, {}),
        required(),
        propMetadata(PersistenceKeys.UPDATED_BY, {}),
        noValidateOnCreateUpdate()
      )
      .apply();
  }
}
TypeORMAdapter.decoration();
Adapter.setCurrent(TypeORMFlavour);
