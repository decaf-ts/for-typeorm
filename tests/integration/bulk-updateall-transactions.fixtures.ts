import mysql from "mysql2/promise";
import { DataSource, DataSourceOptions } from "typeorm";
import {
  Adapter,
  Cascade,
  column,
  Context,
  createdBy,
  createdAt,
  manyToOne,
  Observer,
  pk,
  Repository,
  table,
  tableName,
  transactional,
  unique,
  updatedAt,
  updatedBy,
  version,
} from "@decaf-ts/core";
import { Metadata, uses } from "@decaf-ts/decoration";
import {
  afterUpdate,
  BulkCrudOperationKeys,
  ConflictError,
  InternalError,
  NotFoundError,
  onCreateUpdate,
  OperationKeys,
  onUpdate,
} from "@decaf-ts/db-decorators";
import { model, Model, ModelArg, required } from "@decaf-ts/decorator-validation";
import {
  TypeORMAdapter,
  TypeORMContextLock,
  TypeORMFlavour,
  TypeORMRepository,
} from "../../src";

Model.setBuilder(Model.fromModel);

jest.setTimeout(600000);

const hookLog: string[] = [];

function onCreateUpdateHandler(
  _ctx: any,
  data: any,
  key: string,
  model: any
): void {
  hookLog.push(`onCreateUpdate:${key}:${model.id}:${data.step}`);
  model[key] = `cu:${model.name}:${data.step}`;
}

function onUpdateHandler(
  _ctx: any,
  data: any,
  key: string,
  model: any,
  oldModel: any
): void {
  hookLog.push(
    `onUpdate:${key}:${model.id}:${oldModel?.name ?? "none"}:${data.step}`
  );
  model[key] = `up:${model.name}:${data.step}`;
}

function afterUpdateHandler(
  _ctx: any,
  data: any,
  key: string,
  model: any
): void {
  hookLog.push(`afterUpdate:${key}:${model.id}:${data.step}`);
  model[key] = `after:${model.name}:${data.step}`;
}

@uses(TypeORMFlavour)
@table("tst_saa5768_plain")
@model()
class BulkPlain extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @column()
  @required()
  name!: string;

  @column()
  description?: string;

  constructor(arg?: ModelArg<BulkPlain>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_unique")
@model()
class BulkUnique extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @column()
  @required()
  name!: string;

  @column()
  @required()
  @unique()
  code!: string;

  constructor(arg?: ModelArg<BulkUnique>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_versioned")
@model()
class BulkVersioned extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @column()
  @required()
  name!: string;

  @column()
  @createdAt()
  createdAt!: Date;

  @column()
  @updatedAt()
  updatedAt!: Date;

  @column()
  @createdBy()
  createdBy!: string;

  @column()
  @updatedBy()
  updatedBy!: string;

  @column()
  @version()
  version!: number;

  constructor(arg?: ModelArg<BulkVersioned>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_persistent_versioned")
@model()
class BulkPersistentVersioned extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @column()
  @required()
  name!: string;

  @column()
  @createdAt()
  createdAt!: Date;

  @column()
  @updatedAt()
  updatedAt!: Date;

  @column()
  @version(true)
  version!: number;

  constructor(arg?: ModelArg<BulkPersistentVersioned>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_hooks")
@model()
class BulkHooks extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @column()
  @required()
  name!: string;

  @column()
  @onCreateUpdate(onCreateUpdateHandler, { step: "cu" })
  createUpdateValue?: string;

  @column()
  @onUpdate(onUpdateHandler, { step: "up" })
  updateValue?: string;

  @column()
  @afterUpdate(afterUpdateHandler, { step: "after" })
  afterMarker?: string;

  constructor(arg?: ModelArg<BulkHooks>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_child")
@model()
class BulkChild extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @column()
  @required()
  name!: string;

  constructor(arg?: ModelArg<BulkChild>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_parent")
@model()
class BulkParent extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @column()
  @required()
  name!: string;

  @manyToOne(
    () => BulkChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  @required()
  child!: BulkChild;

  constructor(arg?: ModelArg<BulkParent>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_composite")
@model()
class BulkComposite extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @pk({ type: "String", generated: false })
  tenant!: string;

  @column()
  @required()
  name!: string;

  constructor(arg?: ModelArg<BulkComposite>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_pkonly")
@model()
class BulkPkOnly extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  constructor(arg?: ModelArg<BulkPkOnly>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_saa5768_generated")
@model()
class BulkGenerated extends Model {
  @pk({ type: "Number" })
  id!: number;

  @column()
  @required()
  name!: string;

  constructor(arg?: ModelArg<BulkGenerated>) {
    super(arg);
  }
}

const ALL_MODELS = [
  BulkPlain,
  BulkUnique,
  BulkVersioned,
  BulkPersistentVersioned,
  BulkHooks,
  BulkChild,
  BulkParent,
  BulkComposite,
  BulkPkOnly,
  BulkGenerated,
] as any[];

class TransactionalBulkRepository extends TypeORMRepository<BulkPlain> {
  constructor(adapter: TypeORMAdapter, force = true) {
    super(adapter, BulkPlain, force);
  }

  @transactional()
  async createBatchThenThrow(models: BulkPlain[], ...args: any[]) {
    await this.createAll(models, ...args);
    throw new Error("outer create rollback");
  }

  @transactional()
  async updateBatchThenThrow(models: BulkPlain[], ...args: any[]) {
    await this.updateAll(models, ...args);
    throw new Error("outer update rollback");
  }

  @transactional()
  async mixedBulk(...args: any[]) {
    const created = await this.createAll(
      [
        new BulkPlain({ id: "tx-1", name: "created-1" }),
        new BulkPlain({ id: "tx-2", name: "created-2" }),
      ],
      ...args
    );
    const updated = await this.updateAll(
      [new BulkPlain({ id: "tx-1", name: "updated-1" })],
      ...args
    );
    const deleted = await this.deleteAll(["tx-2"], ...args);
    return { created, updated, deleted };
  }
}

const admin = process.env.TYPEORM_ADMIN_USER || "alfred";
const adminPassword = process.env.TYPEORM_ADMIN_PASSWORD || "password";
const pgHost = process.env.TYPEORM_HOST || "localhost";
const pgPort = Number(process.env.TYPEORM_PORT || 5432);
const mysqlHost = process.env.MYSQL_HOST || "localhost";
const mysqlPort = Number(process.env.MYSQL_PORT || 3306);
const mysqlUser = process.env.MYSQL_USER || "alfred";
const mysqlPassword = process.env.MYSQL_PASSWORD || "password";
const mysqlDatabase = process.env.MYSQL_DATABASE || "alfred";

const flush = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 5000,
  intervalMs = 25
): Promise<void> {
  const start = Date.now();
  for (;;) {
    if (predicate()) return;
    if (Date.now() - start > timeoutMs)
      throw new Error("condition was not met before the timeout");
    await flush(intervalMs);
  }
}

interface ObservedEvent {
  model: any;
  operation: any;
  id: any;
  payload: any;
}

interface BulkHarness {
  name: "postgres" | "mysql";
  adapter: TypeORMAdapter;
  client: DataSource;
  cleanup: () => Promise<void>;
  installDeleteGuard: (blockedId: string) => Promise<void>;
  removeDeleteGuard: () => Promise<void>;
}

const MYSQL_TABLES = ALL_MODELS.map((m) => tableName(m));

export function createPostgresHarness(): () => Promise<BulkHarness> {
  return async () => {
    const stamp = Date.now().toString(36);
    const dbName = `saa5768_bulk_pg_${stamp}`;
    const user = `saa5768_bulk_user_${stamp}`;
    const userPassword = "password";
    const adminConfig: DataSourceOptions = {
      type: "postgres",
      host: pgHost,
      port: pgPort,
      username: admin,
      password: adminPassword,
      database: "alfred",
      ssl: false,
    };
    const adminCon = await TypeORMAdapter.connect(adminConfig);
    try {
      await TypeORMAdapter.deleteDatabase(adminCon, dbName, user);
    } catch (e: unknown) {
      if (!(e instanceof NotFoundError)) throw e;
    }
    try {
      await TypeORMAdapter.deleteUser(adminCon, user, admin);
    } catch (e: unknown) {
      if (!(e instanceof NotFoundError)) throw e;
    }
    await TypeORMAdapter.createDatabase(adminCon, dbName);
    await adminCon.destroy();
    const dbCon = await TypeORMAdapter.connect({
      ...adminConfig,
      database: dbName,
    });
    await TypeORMAdapter.createUser(dbCon, dbName, user, userPassword);
    await TypeORMAdapter.createNotifyFunction(dbCon, user);
    await dbCon.destroy();

    const adapter = new TypeORMAdapter({
      type: "postgres",
      host: pgHost,
      port: pgPort,
      username: user,
      password: userPassword,
      database: dbName,
      synchronize: true,
      logging: false,
    } as DataSourceOptions);
    await adapter.initialize();
    const client = (adapter as any).client as DataSource;
    return {
      name: "postgres",
      adapter,
      client,
      cleanup: async () => {
        try {
          await adapter.shutdown();
        } catch {
          // adapter may not have initialised
        }
        Adapter.unregister(adapter.alias);
        (Repository as any)._cache = {};
        const con = await TypeORMAdapter.connect(adminConfig);
        try {
          await TypeORMAdapter.deleteDatabase(con, dbName, user);
        } finally {
          await TypeORMAdapter.deleteUser(con, user, admin);
          await con.destroy();
        }
      },
      installDeleteGuard: async (blockedId: string) => {
        await client.query(
          `DROP TABLE IF EXISTS tst_saa5768_delete_guard`
        );
        await client.query(
          `CREATE TABLE tst_saa5768_delete_guard (id varchar(64) PRIMARY KEY, parent_id varchar(64) NOT NULL REFERENCES "tst_saa5768_plain" ("id") ON DELETE RESTRICT)`
        );
        await client.query(
          `INSERT INTO tst_saa5768_delete_guard (id, parent_id) VALUES ('guard', '${blockedId}')`
        );
      },
      removeDeleteGuard: async () => {
        await client.query(
          `DROP TABLE IF EXISTS tst_saa5768_delete_guard`
        );
      },
    };
  };
}

export function createMysqlHarness(): () => Promise<BulkHarness> {
  return async () => {
    const con = await mysql.createConnection({
      host: mysqlHost,
      port: mysqlPort,
      user: mysqlUser,
      password: mysqlPassword,
      database: mysqlDatabase,
    });
    const dropOurTables = async () => {
      await con.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const table of MYSQL_TABLES)
        await con.query(`DROP TABLE IF EXISTS \`${table}\``);
      await con.query("SET FOREIGN_KEY_CHECKS = 1");
    };
    await dropOurTables();
    const adapter = new TypeORMAdapter({
      type: "mysql",
      host: mysqlHost,
      port: mysqlPort,
      username: mysqlUser,
      password: mysqlPassword,
      database: mysqlDatabase,
      synchronize: true,
      logging: false,
    } as DataSourceOptions);
    await adapter.initialize();
    const client = (adapter as any).client as DataSource;
    return {
      name: "mysql",
      adapter,
      client,
      cleanup: async () => {
        try {
          await adapter.shutdown();
        } catch {
          // adapter may not have initialised
        }
        Adapter.unregister(adapter.alias);
        (Repository as any)._cache = {};
        try {
          await con.query("DROP TABLE IF EXISTS `tst_saa5768_delete_guard`");
          await dropOurTables();
        } finally {
          await con.end().catch(() => undefined);
        }
      },
      installDeleteGuard: async (blockedId: string) => {
        await con.query(
          "SET FOREIGN_KEY_CHECKS = 0"
        );
        await con.query("DROP TABLE IF EXISTS `tst_saa5768_delete_guard`");
        await con.query("SET FOREIGN_KEY_CHECKS = 1");
        await con.query(
          "CREATE TABLE `tst_saa5768_delete_guard` (`id` VARCHAR(64) PRIMARY KEY, `parent_id` VARCHAR(64) NOT NULL, CONSTRAINT `saa5768_delete_guard_fk` FOREIGN KEY (`parent_id`) REFERENCES `tst_saa5768_plain` (`id`) ON DELETE RESTRICT)"
        );
        await con.query(
          `INSERT INTO \`tst_saa5768_delete_guard\` (\`id\`, \`parent_id\`) VALUES ('guard', '${blockedId}')`
        );
      },
      removeDeleteGuard: async () => {
        await con.query("SET FOREIGN_KEY_CHECKS = 0");
        await con.query("DROP TABLE IF EXISTS `tst_saa5768_delete_guard`");
        await con.query("SET FOREIGN_KEY_CHECKS = 1");
      },
    };
  };
}

function makeContext(
  operation: string,
  model: any,
  overrides: Record<string, any> = {}
): Promise<Context<any>> {
  return Context.from(operation, overrides, model) as Promise<Context<any>>;
}

export function runDialectSuite(
  label: string,
  createHarness: () => Promise<BulkHarness>
): void {
  describe(`TypeORM batched bulk operations and Option A transactions (${label})`, () => {
    let harness: BulkHarness;
    let adapter: TypeORMAdapter;
    let plainRepo: TypeORMRepository<BulkPlain>;
    let uniqueRepo: TypeORMRepository<BulkUnique>;
    let versionedRepo: TypeORMRepository<BulkVersioned>;
    let persistentVersionedRepo: TypeORMRepository<BulkPersistentVersioned>;
    let hookRepo: TypeORMRepository<BulkHooks>;
    let childRepo: TypeORMRepository<BulkChild>;
    let parentRepo: TypeORMRepository<BulkParent>;
    let compositeRepo: TypeORMRepository<BulkComposite>;
    let pkOnlyRepo: TypeORMRepository<BulkPkOnly>;
    let generatedRepo: TypeORMRepository<BulkGenerated>;

    beforeAll(async () => {
      harness = await createHarness();
      adapter = harness.adapter;
      plainRepo = new TypeORMRepository(adapter, BulkPlain, true);
      uniqueRepo = new TypeORMRepository(adapter, BulkUnique, true);
      versionedRepo = new TypeORMRepository(adapter, BulkVersioned, true);
      persistentVersionedRepo = new TypeORMRepository(
        adapter,
        BulkPersistentVersioned,
        true
      );
      hookRepo = new TypeORMRepository(adapter, BulkHooks, true);
      childRepo = new TypeORMRepository(adapter, BulkChild, true);
      parentRepo = new TypeORMRepository(adapter, BulkParent, true);
      compositeRepo = new TypeORMRepository(adapter, BulkComposite, true);
      pkOnlyRepo = new TypeORMRepository(adapter, BulkPkOnly, true);
      generatedRepo = new TypeORMRepository(adapter, BulkGenerated, true);
    });

    afterAll(async () => {
      if (harness) await harness.cleanup();
    });

    beforeEach(async () => {
      hookLog.length = 0;
      for (const model of [
        BulkParent,
        BulkChild,
        BulkPlain,
        BulkUnique,
        BulkVersioned,
        BulkPersistentVersioned,
        BulkHooks,
        BulkComposite,
        BulkPkOnly,
        BulkGenerated,
      ]) {
        const repo = new TypeORMRepository(adapter, model as any, true);
        const rows = await repo.select().execute();
        if (rows.length) await repo.deleteAll(rows.map((r: any) => r.id));
      }
    });

    async function seedPlain(
      entries: Array<{ id: string; name: string; description?: string }>
    ): Promise<void> {
      await plainRepo.createAll(
        entries.map((e) => new BulkPlain(e)),
        await makeContext(BulkCrudOperationKeys.CREATE_ALL, BulkPlain, {
          bulkChunkSize: 2,
        })
      );
    }

    it("createAll returns records in input order across chunk boundaries and commits once", async () => {
      const ids = ["9", "1", "8", "2", "7", "3", "6", "4", "5"];
      const models = ids.map((id) => new BulkPlain({ id, name: `n-${id}` }));
      const beginSpy = jest.spyOn(TypeORMContextLock.prototype, "begin");
      const commitSpy = jest.spyOn(TypeORMContextLock.prototype, "commit");
      const rollbackSpy = jest.spyOn(TypeORMContextLock.prototype, "rollback");
      try {
        const ctx = await makeContext(
          BulkCrudOperationKeys.CREATE_ALL,
          BulkPlain,
          { bulkChunkSize: 2 }
        );
        const created = await adapter.createAll(
          Metadata.constr(BulkPlain as any),
          ids,
          models.map((m) => ({ id: m.id, name: m.name })),
          ctx
        );
        expect(created.map((r: any) => String(r.id))).toEqual(ids);
        expect(created.map((r: any) => r.name)).toEqual(
          ids.map((id) => `n-${id}`)
        );
        expect(beginSpy).toHaveBeenCalledTimes(1);
        expect(commitSpy).toHaveBeenCalledTimes(1);
        expect(rollbackSpy).not.toHaveBeenCalled();
        expect(ctx.getOrUndefined("transactionLock")).toBeUndefined();
        const stored = await plainRepo.readAll(ids as any[]);
        const storedById = new Map(stored.map((m) => [m.id, m.name]));
        expect(Array.from(storedById.keys()).sort()).toEqual([...ids].sort());
        for (const id of ids)
          expect(storedById.get(id)).toBe(`n-${id}`);
      } finally {
        beginSpy.mockRestore();
        commitSpy.mockRestore();
        rollbackSpy.mockRestore();
      }
    });

    it("createAll resolves generated ids, keeps input order and chunks inserts", async () => {
      if (harness.name !== "postgres") {
        console.warn(
          "[saa5768] MySQL TypeORMSequence is PostgreSQL-specific; skipping generated createAll id check on mysql"
        );
        return;
      }
      const names = ["g-a", "g-b", "g-c", "g-d", "g-e", "g-f", "g-g"];
      const ctx = await makeContext(
        BulkCrudOperationKeys.CREATE_ALL,
        BulkGenerated,
        { bulkChunkSize: 2 }
      );
      const created = await generatedRepo.createAll(
        names.map((name) => new BulkGenerated({ name })),
        ctx
      );
      expect(created).toHaveLength(names.length);
      expect(created.map((m) => m.name)).toEqual(names);
      const ids = created.map((m) => m.id);
      expect(ids.every((id) => typeof id !== "undefined" && id !== null)).toBe(
        true
      );
      expect(new Set(ids).size).toBe(ids.length);
      const stored = await generatedRepo.readAll(ids);
      expect(stored.map((m) => m.name)).toEqual(names);
    });

    it("updateAll updates generated numeric PK rows in place without inserting duplicates", async () => {
      if (harness.name !== "postgres") {
        console.warn(
          "[saa5768] MySQL TypeORMSequence is PostgreSQL-specific; skipping generated updateAll check on mysql"
        );
        return;
      }
      const created = await generatedRepo.createAll(
        [
          new BulkGenerated({ name: "g1" }),
          new BulkGenerated({ name: "g2" }),
          new BulkGenerated({ name: "g3" }),
        ],
        await makeContext(BulkCrudOperationKeys.CREATE_ALL, BulkGenerated, {
          bulkChunkSize: 2,
        })
      );
      const updated = await generatedRepo.updateAll(
        created.map(
          (m) => new BulkGenerated({ id: m.id, name: `new-${m.name}` })
        ),
        await makeContext(BulkCrudOperationKeys.UPDATE_ALL, BulkGenerated, {
          bulkChunkSize: 2,
        })
      );
      expect(updated.map((m) => m.id)).toEqual(created.map((m) => m.id));
      const rows = await generatedRepo.select().execute();
      expect(rows).toHaveLength(created.length);
      expect(updated.map((m) => m.name)).toEqual(
        created.map((m) => `new-${m.name}`)
      );
      expect(rows.map((r: any) => r.name).sort()).toEqual(
        created.map((m) => `new-${m.name}`).sort()
      );
    });

    it("standalone createAll failure in a later chunk rolls back earlier chunks", async () => {
      await seedPlain([{ id: "1", name: "seed" }]);
      const models = [
        new BulkPlain({ id: "2", name: "new-2" }),
        new BulkPlain({ id: "3", name: "new-3" }),
        new BulkPlain({ id: "4", name: "new-4" }),
        new BulkPlain({ id: "1", name: "new-1" }),
      ];
      const ctx = await makeContext(
        BulkCrudOperationKeys.CREATE_ALL,
        BulkPlain,
        { bulkChunkSize: 2 }
      );
      let createError: unknown;
      try {
        await plainRepo.createAll(models, ctx);
      } catch (e) {
        createError = e;
      }
      expect(createError).toBeDefined();
      // TypeORMAdapter.parseError walks driverError/cause chains and MySQL
      // codes, so duplicate-key conflicts normalize to ConflictError on every
      // dialect.
      expect(createError).toBeInstanceOf(ConflictError);
      const rows = await plainRepo.select().execute();
      expect(rows.map((r) => r.id)).toEqual(["1"]);
      expect(rows[0].name).toBe("seed");
    });

    it("createAll inside @transactional joins the outer transaction and outer rollback undoes the batch", async () => {
      const txRepo = new TransactionalBulkRepository(adapter);
      const beginSpy = jest.spyOn(TypeORMContextLock.prototype, "begin");
      const commitSpy = jest.spyOn(TypeORMContextLock.prototype, "commit");
      const rollbackSpy = jest.spyOn(TypeORMContextLock.prototype, "rollback");
      try {
        await expect(
          txRepo.createBatchThenThrow([
            new BulkPlain({ id: "t1", name: "t1" }),
            new BulkPlain({ id: "t2", name: "t2" }),
          ])
        ).rejects.toThrow("outer create rollback");
        expect(beginSpy).toHaveBeenCalledTimes(1);
        expect(commitSpy).not.toHaveBeenCalled();
        expect(rollbackSpy).toHaveBeenCalledTimes(1);
        const rows = await plainRepo.select().execute();
        expect(rows).toHaveLength(0);
      } finally {
        beginSpy.mockRestore();
        commitSpy.mockRestore();
        rollbackSpy.mockRestore();
      }
    });

    it("createAll/updateAll/deleteAll inside one @transactional share a single begin/commit pair", async () => {
      const txRepo = new TransactionalBulkRepository(adapter);
      const beginSpy = jest.spyOn(TypeORMContextLock.prototype, "begin");
      const commitSpy = jest.spyOn(TypeORMContextLock.prototype, "commit");
      const rollbackSpy = jest.spyOn(TypeORMContextLock.prototype, "rollback");
      try {
        const result = await txRepo.mixedBulk();
        expect(result.created.map((m: any) => m.id)).toEqual(["tx-1", "tx-2"]);
        expect(result.deleted.map((m: any) => m.id)).toEqual(["tx-2"]);
        expect(beginSpy).toHaveBeenCalledTimes(1);
        expect(commitSpy).toHaveBeenCalledTimes(1);
        expect(rollbackSpy).not.toHaveBeenCalled();
        const rows = await plainRepo.select().execute();
        expect(rows.map((r) => r.id)).toEqual(["tx-1"]);
        expect(rows[0].name).toBe("updated-1");
      } finally {
        beginSpy.mockRestore();
        commitSpy.mockRestore();
        rollbackSpy.mockRestore();
      }
    });

    it("updateAll inside @transactional joins the outer transaction and outer rollback undoes the batch", async () => {
      await seedPlain([
        { id: "1", name: "one" },
        { id: "2", name: "two" },
        { id: "3", name: "three" },
      ]);
      const txRepo = new TransactionalBulkRepository(adapter);
      const beginSpy = jest.spyOn(TypeORMContextLock.prototype, "begin");
      const commitSpy = jest.spyOn(TypeORMContextLock.prototype, "commit");
      const rollbackSpy = jest.spyOn(TypeORMContextLock.prototype, "rollback");
      try {
        await expect(
          txRepo.updateBatchThenThrow([
            new BulkPlain({ id: "1", name: "changed-1" }),
            new BulkPlain({ id: "2", name: "changed-2" }),
          ])
        ).rejects.toThrow("outer update rollback");
        expect(beginSpy).toHaveBeenCalledTimes(1);
        expect(commitSpy).not.toHaveBeenCalled();
        expect(rollbackSpy).toHaveBeenCalledTimes(1);
        const rows = await plainRepo.readAll(["1", "2", "3"] as any[]);
        expect(rows.map((r) => r.name)).toEqual(["one", "two", "three"]);
      } finally {
        beginSpy.mockRestore();
        commitSpy.mockRestore();
        rollbackSpy.mockRestore();
      }
    });

    it("updateAll handles chunk boundaries, fills omitted fields and preserves input order", async () => {
      const ids = ["9", "1", "8", "2", "7", "3", "6", "4", "5"];
      await seedPlain(
        ids.map((id) => ({
          id,
          name: `old-${id}`,
          description: `desc-${id}`,
        }))
      );

      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkPlain,
        {
          bulkChunkSize: 2,
          applyUpdateValidation: false,
          mergeForUpdate: false,
        }
      );
      // Partial payloads prove omitted columns are filled from the stored rows
      // inside the fast path.
      const updated = await plainRepo.updateAll(
        ids.map((id) => new BulkPlain({ id, name: `new-${id}` })),
        ctx
      );
      expect(updated.map((r: any) => String(r.id))).toEqual(ids);
      expect(updated.map((r: any) => r.name)).toEqual(
        ids.map((id) => `new-${id}`)
      );
      expect(updated.map((r: any) => r.description)).toEqual(
        ids.map((id) => `desc-${id}`)
      );

      const stored = await plainRepo.readAll(ids as any[]);
      const storedById = new Map(stored.map((m) => [m.id, m]));
      expect(Array.from(storedById.keys()).sort()).toEqual([...ids].sort());
      for (const id of ids) {
        expect(storedById.get(id)?.name).toBe(`new-${id}`);
        expect(storedById.get(id)?.description).toBe(`desc-${id}`);
      }
    });

    it("updateAll returns records ordered by input PK order through the repository", async () => {
      await seedPlain([
        { id: "1", name: "one" },
        { id: "2", name: "two" },
        { id: "3", name: "three" },
      ]);
      const order = ["3", "1", "2"];
      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkPlain,
        {
          bulkChunkSize: 2,
          applyUpdateValidation: false,
          mergeForUpdate: false,
        }
      );
      const updated = await plainRepo.updateAll(
        order.map((id) => new BulkPlain({ id, name: `r-${id}` })),
        ctx
      );
      expect(updated.map((m) => m.id)).toEqual(order);
      expect(updated.map((m) => m.name)).toEqual(order.map((id) => `r-${id}`));
    });

    it("updateAll missing PK preflight raises NotFoundError and leaves rows untouched", async () => {
      await seedPlain([
        { id: "1", name: "one" },
        { id: "2", name: "two" },
      ]);
      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkPlain,
        {
          bulkChunkSize: 1,
          applyUpdateValidation: false,
          mergeForUpdate: false,
        }
      );
      await expect(
        plainRepo.updateAll(
          [
            new BulkPlain({ id: "1", name: "changed" }),
            new BulkPlain({ id: "missing", name: "nope" }),
          ],
          ctx
        )
      ).rejects.toBeInstanceOf(NotFoundError);
      const rows = await plainRepo.readAll(["1", "2"] as any[]);
      expect(rows.map((r) => r.name)).toEqual(["one", "two"]);
    });

    it("updateAll unique conflict in a later chunk raises ConflictError and rolls back earlier chunks", async () => {
      await uniqueRepo.createAll(
        ["1", "2", "3", "4"].map(
          (id) =>
            new BulkUnique({ id, name: `u-${id}`, code: `code-${id}` })
        ),
        await makeContext(BulkCrudOperationKeys.CREATE_ALL, BulkUnique, {
          bulkChunkSize: 2,
        })
      );
      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkUnique,
        { bulkChunkSize: 2 }
      );
      let updateError: unknown;
      try {
        await uniqueRepo.updateAll(
          [
            new BulkUnique({ id: "1", name: "changed-1", code: "new-code-1" }),
            new BulkUnique({ id: "2", name: "changed-2", code: "new-code-2" }),
            new BulkUnique({ id: "3", name: "changed-3", code: "code-4" }),
          ],
          ctx
        );
      } catch (e) {
        updateError = e;
      }
      expect(updateError).toBeDefined();
      // See the parseError note above: every dialect normalizes the unique
      // conflict to ConflictError.
      expect(updateError).toBeInstanceOf(ConflictError);
      const rows = await uniqueRepo.readAll(["1", "2", "3", "4"] as any[]);
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const id of ["1", "2", "3", "4"]) {
        expect(byId.get(id)?.name).toBe(`u-${id}`);
        expect(byId.get(id)?.code).toBe(`code-${id}`);
      }
    });

    it("updateAll duplicate input PKs falls back to serial updates with last-wins parity", async () => {
      await seedPlain([
        { id: "1", name: "one", description: "d1" },
        { id: "2", name: "two", description: "d2" },
      ]);
      const models = [
        new BulkPlain({ id: "1", name: "first" }),
        new BulkPlain({ id: "2", name: "only" }),
        new BulkPlain({ id: "1", name: "last" }),
      ];
      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkPlain,
        {
          bulkChunkSize: 2,
          applyUpdateValidation: false,
          mergeForUpdate: false,
        }
      );
      const updated = await plainRepo.updateAll(models, ctx);
      expect(updated.map((m) => m.id)).toEqual(["1", "2", "1"]);
      expect(updated.map((m) => m.name)).toEqual(["first", "only", "last"]);
      const rows = await plainRepo.readAll(["1", "2"] as any[]);
      expect(rows.map((r) => r.name)).toEqual(["last", "only"]);
      expect(rows.map((r) => r.description)).toEqual(["d1", "d2"]);

      // Serial-loop parity on the same shape
      await plainRepo.deleteAll(["1", "2"] as any[]);
      await seedPlain([
        { id: "1", name: "one", description: "d1" },
        { id: "2", name: "two", description: "d2" },
      ]);
      const serial = [];
      for (const m of models) serial.push(await plainRepo.update(m));
      expect(serial.map((m) => m.id)).toEqual(["1", "2", "1"]);
      expect(serial.map((m) => m.name)).toEqual(["first", "only", "last"]);
      const afterSerial = await plainRepo.readAll(["1", "2"] as any[]);
      expect(afterSerial.map((r) => r.name)).toEqual(["last", "only"]);
    });

    it("updateAll relation-bearing models falls back to serial update semantics", async () => {
      const children = await childRepo.createAll(
        [
          new BulkChild({ id: "c1", name: "child-1" }),
          new BulkChild({ id: "c2", name: "child-2" }),
        ],
        await makeContext(BulkCrudOperationKeys.CREATE_ALL, BulkChild, {
          bulkChunkSize: 2,
        })
      );
      const childById = new Map(children.map((c) => [c.id, c]));
      for (const id of ["p1", "p2"]) {
        await parentRepo.create(
          new BulkParent({
            id,
            name: `old-${id}`,
            child: childById.get(id === "p1" ? "c1" : "c2") as BulkChild,
          })
        );
      }
      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkParent,
        { bulkChunkSize: 2, applyUpdateValidation: false, mergeForUpdate: false }
      );
      const updated = await parentRepo.updateAll(
        [
          new BulkParent({
            id: "p2",
            name: "new-p2",
            child: childById.get("c2") as BulkChild,
          }),
          new BulkParent({
            id: "p1",
            name: "new-p1",
            child: childById.get("c1") as BulkChild,
          }),
        ],
        ctx
      );
      expect(updated.map((m) => m.id)).toEqual(["p2", "p1"]);
      const stored = await parentRepo.readAll(["p1", "p2"] as any[]);
      expect(stored.map((r) => r.name)).toEqual(["new-p1", "new-p2"]);
    });

    it("updateAll composite PKs falls back to serial updates inside the transaction", async () => {
      await compositeRepo.createAll(
        [
          new BulkComposite({ id: "1", tenant: "t1", name: "old-1" }),
          new BulkComposite({ id: "2", tenant: "t2", name: "old-2" }),
        ],
        await makeContext(BulkCrudOperationKeys.CREATE_ALL, BulkComposite, {
          bulkChunkSize: 2,
        })
      );
      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkComposite,
        { bulkChunkSize: 2, applyUpdateValidation: false, mergeForUpdate: false }
      );
      const updated = await compositeRepo.updateAll(
        [
          new BulkComposite({ id: "2", tenant: "t2", name: "new-2" }),
          new BulkComposite({ id: "1", tenant: "t1", name: "new-1" }),
        ],
        ctx
      );
      expect(updated.map((m) => m.id)).toEqual(["2", "1"]);
      expect(updated.map((m) => m.name)).toEqual(["new-2", "new-1"]);
      const stored = await compositeRepo.readAll(["1", "2"] as any[]);
      expect(stored.map((r) => r.name)).toEqual(["new-1", "new-2"]);
    });

    it("updateAll models with no updatable columns stay ordered and succeed", async () => {
      await pkOnlyRepo.createAll(
        [new BulkPkOnly({ id: "2" }), new BulkPkOnly({ id: "1" })],
        await makeContext(BulkCrudOperationKeys.CREATE_ALL, BulkPkOnly, {
          bulkChunkSize: 2,
        })
      );
      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkPkOnly,
        { bulkChunkSize: 2, applyUpdateValidation: false }
      );
      const updated = await pkOnlyRepo.updateAll(
        [new BulkPkOnly({ id: "1" }), new BulkPkOnly({ id: "2" })],
        ctx
      );
      expect(updated.map((m) => m.id)).toEqual(["1", "2"]);
    });

    it("version and ownership decorators match serial update parity in bulk", async () => {
      const createCtx = await makeContext(
        BulkCrudOperationKeys.CREATE_ALL,
        BulkVersioned,
        { bulkChunkSize: 2, user: "creator" }
      );
      const created = await versionedRepo.createAll(
        [
          new BulkVersioned({ id: "bulk-1", name: "b1" }),
          new BulkVersioned({ id: "bulk-2", name: "b2" }),
          new BulkVersioned({ id: "serial-1", name: "s1" }),
          new BulkVersioned({ id: "serial-2", name: "s2" }),
        ],
        createCtx
      );
      expect(created.every((m) => m.version === 1)).toBe(true);
      expect(created.every((m) => m.createdBy === "creator")).toBe(true);
      expect(created.every((m) => m.createdAt instanceof Date)).toBe(true);

      const updateCtx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkVersioned,
        { bulkChunkSize: 2, user: "updater" }
      );
      const bulkUpdated = await versionedRepo.updateAll(
        [
          new BulkVersioned({ id: "bulk-1", name: "b1-new" }),
          new BulkVersioned({ id: "bulk-2", name: "b2-new" }),
        ],
        updateCtx
      );
      expect(bulkUpdated.map((m) => m.id)).toEqual(["bulk-1", "bulk-2"]);
      expect(bulkUpdated.map((m) => m.version)).toEqual([2, 2]);
      expect(bulkUpdated.map((m) => m.createdBy)).toEqual([
        "creator",
        "creator",
      ]);
      expect(bulkUpdated.map((m) => m.updatedBy)).toEqual([
        "updater",
        "updater",
      ]);

      const serialUpdates = [];
      for (const m of [
        new BulkVersioned({ id: "serial-1", name: "s1-new" }),
        new BulkVersioned({ id: "serial-2", name: "s2-new" }),
      ]) {
        serialUpdates.push(
          await versionedRepo.update(
            m,
            await makeContext(OperationKeys.UPDATE, BulkVersioned, {
              user: "updater",
            })
          )
        );
      }
      expect(serialUpdates.map((m) => m.version)).toEqual([2, 2]);
      expect(serialUpdates.map((m) => m.createdBy)).toEqual([
        "creator",
        "creator",
      ]);
      expect(serialUpdates.map((m) => m.updatedBy)).toEqual([
        "updater",
        "updater",
      ]);
    });

    it("updatedAt advances on bulk update and matches serial update parity", async () => {
      const createCtx = await makeContext(
        BulkCrudOperationKeys.CREATE_ALL,
        BulkVersioned,
        { bulkChunkSize: 2, user: "creator" }
      );
      await versionedRepo.createAll(
        [
          new BulkVersioned({ id: "ts-bulk-1", name: "b1" }),
          new BulkVersioned({ id: "ts-bulk-2", name: "b2" }),
          new BulkVersioned({ id: "ts-serial-1", name: "s1" }),
          new BulkVersioned({ id: "ts-serial-2", name: "s2" }),
        ],
        createCtx
      );
      const before = await versionedRepo.readAll([
        "ts-bulk-1",
        "ts-bulk-2",
        "ts-serial-1",
        "ts-serial-2",
      ] as any[]);
      const beforeById = new Map(before.map((m) => [m.id, m]));
      // MySQL DATETIME columns store second precision by default, so wait past
      // the next second boundary before comparing updatedAt advancement.
      await new Promise((resolve) => setTimeout(resolve, 1100));

      const bulkUpdated = await versionedRepo.updateAll(
        [
          new BulkVersioned({ id: "ts-bulk-1", name: "b1-new" }),
          new BulkVersioned({ id: "ts-bulk-2", name: "b2-new" }),
        ],
        await makeContext(BulkCrudOperationKeys.UPDATE_ALL, BulkVersioned, {
          bulkChunkSize: 2,
          user: "updater",
        })
      );
      expect(bulkUpdated.map((m) => m.id)).toEqual([
        "ts-bulk-1",
        "ts-bulk-2",
      ]);
      for (const m of bulkUpdated) {
        expect(m.createdAt.getTime()).toBe(
          beforeById.get(m.id)!.createdAt.getTime()
        );
        expect(m.updatedAt.getTime()).toBeGreaterThan(
          beforeById.get(m.id)!.updatedAt.getTime()
        );
      }

      const serialUpdates = [];
      for (const id of ["ts-serial-1", "ts-serial-2"]) {
        serialUpdates.push(
          await versionedRepo.update(
            new BulkVersioned({ id, name: `${id}-new` }),
            await makeContext(OperationKeys.UPDATE, BulkVersioned, {
              user: "updater",
            })
          )
        );
      }
      for (const m of serialUpdates) {
        expect(m.createdAt.getTime()).toBe(
          beforeById.get(m.id)!.createdAt.getTime()
        );
        expect(m.updatedAt.getTime()).toBeGreaterThan(
          beforeById.get(m.id)!.updatedAt.getTime()
        );
      }
    });

    it("@version(true) persists bulk increments across delete/recreate", async () => {
      if (harness.name !== "postgres") {
        console.warn(
          "[saa5768] MySQL TypeORMSequence is PostgreSQL-specific; skipping persistent @version(true) bulk check on mysql"
        );
        return;
      }
      const createCtx = await makeContext(
        BulkCrudOperationKeys.CREATE_ALL,
        BulkPersistentVersioned,
        { bulkChunkSize: 2 }
      );
      const updateCtx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkPersistentVersioned,
        { bulkChunkSize: 2 }
      );
      const first = await persistentVersionedRepo.createAll(
        [
          new BulkPersistentVersioned({ id: "v1", name: "v1" }),
          new BulkPersistentVersioned({ id: "v2", name: "v2" }),
        ],
        createCtx
      );
      expect(first.map((m) => m.version)).toEqual([1, 1]);
      const second = await persistentVersionedRepo.updateAll(
        first.map(
          (m) =>
            new BulkPersistentVersioned({ id: m.id, name: `${m.name}-2` })
        ),
        updateCtx
      );
      expect(second.map((m) => m.version)).toEqual([2, 2]);
      await persistentVersionedRepo.deleteAll(["v1", "v2"]);
      const recreated = await persistentVersionedRepo.createAll(
        [
          new BulkPersistentVersioned({ id: "v1", name: "v1" }),
          new BulkPersistentVersioned({ id: "v2", name: "v2" }),
        ],
        createCtx
      );
      expect(recreated.map((m) => m.version)).toEqual([3, 3]);
    });

    it("hooks (onCreateUpdate/onUpdate/afterUpdate) run in order and match serial update parity", async () => {
      hookLog.length = 0;
      const createCtx = await makeContext(
        BulkCrudOperationKeys.CREATE_ALL,
        BulkHooks,
        { bulkChunkSize: 2 }
      );
      const created = await hookRepo.createAll(
        [
          new BulkHooks({ id: "1", name: "base-1" }),
          new BulkHooks({ id: "2", name: "base-2" }),
          new BulkHooks({ id: "3", name: "base-3" }),
        ],
        createCtx
      );
      expect(created.map((m) => m.createUpdateValue)).toEqual([
        "cu:base-1:cu",
        "cu:base-2:cu",
        "cu:base-3:cu",
      ]);
      expect(hookLog).toEqual([
        "onCreateUpdate:createUpdateValue:1:cu",
        "onCreateUpdate:createUpdateValue:2:cu",
        "onCreateUpdate:createUpdateValue:3:cu",
      ]);

      hookLog.length = 0;
      const bulkCtx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkHooks,
        { bulkChunkSize: 2 }
      );
      const bulkUpdated = await hookRepo.updateAll(
        ["1", "2", "3"].map(
          (id) => new BulkHooks({ id, name: `bulk-${id}` })
        ),
        bulkCtx
      );
      const bulkLog = [...hookLog];
      expect(
        bulkLog.filter((e) => e.startsWith("onUpdate:"))
      ).toEqual([
        "onUpdate:updateValue:1:base-1:up",
        "onUpdate:updateValue:2:base-2:up",
        "onUpdate:updateValue:3:base-3:up",
      ]);
      expect(
        bulkLog.filter((e) => e.startsWith("onCreateUpdate:"))
      ).toEqual([
        "onCreateUpdate:createUpdateValue:1:cu",
        "onCreateUpdate:createUpdateValue:2:cu",
        "onCreateUpdate:createUpdateValue:3:cu",
      ]);
      expect(
        bulkLog.filter((e) => e.startsWith("afterUpdate:"))
      ).toEqual([
        "afterUpdate:afterMarker:1:after",
        "afterUpdate:afterMarker:2:after",
        "afterUpdate:afterMarker:3:after",
      ]);
      expect(bulkUpdated.map((m) => m.updateValue)).toEqual([
        "up:bulk-1:up",
        "up:bulk-2:up",
        "up:bulk-3:up",
      ]);
      expect(bulkUpdated.map((m) => m.createUpdateValue)).toEqual([
        "cu:bulk-1:cu",
        "cu:bulk-2:cu",
        "cu:bulk-3:cu",
      ]);
      expect(bulkUpdated.map((m) => m.afterMarker)).toEqual([
        "after:bulk-1:after",
        "after:bulk-2:after",
        "after:bulk-3:after",
      ]);

      // Reset rows to baseline and compare with serial updates
      await hookRepo.deleteAll(["1", "2", "3"]);
      await hookRepo.createAll(
        [
          new BulkHooks({ id: "1", name: "base-1" }),
          new BulkHooks({ id: "2", name: "base-2" }),
          new BulkHooks({ id: "3", name: "base-3" }),
        ],
        await makeContext(BulkCrudOperationKeys.CREATE_ALL, BulkHooks, {
          bulkChunkSize: 2,
        })
      );
      hookLog.length = 0;
      for (const id of ["1", "2", "3"])
        await hookRepo.update(
          new BulkHooks({ id, name: `bulk-${id}` }),
          await makeContext(OperationKeys.UPDATE, BulkHooks)
        );
      const serialLog = [...hookLog];
      for (const id of ["1", "2", "3"]) {
        expect(
          serialLog.filter((e) => e.split(":")[2] === id)
        ).toEqual(bulkLog.filter((e) => e.split(":")[2] === id));
      }
      for (const handler of [
        "onCreateUpdate:",
        "onUpdate:",
        "afterUpdate:",
      ]) {
        expect(
          serialLog
            .filter((e) => e.startsWith(handler))
            .map((e) => e.split(":")[2])
        ).toEqual(["1", "2", "3"]);
        expect(
          bulkLog
            .filter((e) => e.startsWith(handler))
            .map((e) => e.split(":")[2])
        ).toEqual(["1", "2", "3"]);
      }
    });

    it("observer notifications for fast-path updateAll are per-row, ordered, and match serial updates", async () => {
      await seedPlain([
        { id: "1", name: "one" },
        { id: "2", name: "two" },
        { id: "3", name: "three" },
        { id: "4", name: "four" },
      ]);
      const events: ObservedEvent[] = [];
      const observer: Observer = {
        refresh: (model: any, operation: any, id: any, payload: any) => {
          events.push({ model, operation, id, payload });
          return Promise.resolve();
        },
      };
      const unobserve = plainRepo.observe(observer);
      await flush(150);
      events.length = 0;

      const order = ["3", "1", "4", "2"];
      try {
        const ctx = await makeContext(
          BulkCrudOperationKeys.UPDATE_ALL,
          BulkPlain,
          {
            bulkChunkSize: 2,
            applyUpdateValidation: false,
            mergeForUpdate: false,
          }
        );
        await plainRepo.updateAll(
          order.map(
            (id) => new BulkPlain({ id, name: `obs-${id}` })
          ),
          ctx
        );
        await waitFor(
          () =>
            events.filter(
              (e) =>
                e.operation === OperationKeys.UPDATE &&
                !Array.isArray(e.id)
            ).length >= order.length
        );
        const bulkEvents = events.filter(
          (e) =>
            e.operation === OperationKeys.UPDATE && !Array.isArray(e.id)
        );
        expect(bulkEvents).toHaveLength(order.length);
        expect(bulkEvents.map((e) => String(e.id))).toEqual(order);

        // serial reference
        await plainRepo.deleteAll(["1", "2", "3", "4"] as any[]);
        events.length = 0;
        await seedPlain(order.map((id) => ({ id, name: `base-${id}` })));
        events.length = 0;
        for (const id of order)
          await plainRepo.update(
            new BulkPlain({ id, name: `obs-${id}` }),
            await makeContext(OperationKeys.UPDATE, BulkPlain, {
              applyUpdateValidation: false,
              mergeForUpdate: false,
            })
          );
        await waitFor(
          () =>
            events.filter(
              (e) =>
                e.operation === OperationKeys.UPDATE &&
                !Array.isArray(e.id)
            ).length >= order.length
        );
        const serialEvents = events.filter(
          (e) =>
            e.operation === OperationKeys.UPDATE && !Array.isArray(e.id)
        );
        expect(serialEvents).toHaveLength(order.length);
        expect(serialEvents.map((e) => String(e.id))).toEqual(order);
      } finally {
        unobserve();
        await flush(50);
      }
    });

    it("relation-bearing updateAll preserves serial observer behavior and ordering", async () => {
      const children = await childRepo.createAll(
        [
          new BulkChild({ id: "c1", name: "c1" }),
          new BulkChild({ id: "c2", name: "c2" }),
          new BulkChild({ id: "c3", name: "c3" }),
        ],
        await makeContext(BulkCrudOperationKeys.CREATE_ALL, BulkChild, {
          bulkChunkSize: 2,
        })
      );
      const childById = new Map(children.map((c) => [c.id, c]));
      for (const [id, cid] of [
        ["p1", "c1"],
        ["p2", "c2"],
        ["p3", "c3"],
      ] as [string, string][]) {
        await parentRepo.create(
          new BulkParent({
            id,
            name: `old-${id}`,
            child: childById.get(cid) as BulkChild,
          })
        );
      }
      const events: ObservedEvent[] = [];
      const observer: Observer = {
        refresh: (model: any, operation: any, id: any, payload: any) => {
          events.push({ model, operation, id, payload });
          return Promise.resolve();
        },
      };
      const unobserve = parentRepo.observe(observer);
      await flush(150);
      events.length = 0;
      const order = ["p2", "p1", "p3"];
      try {
        const ctx = await makeContext(
          BulkCrudOperationKeys.UPDATE_ALL,
          BulkParent,
          {
            bulkChunkSize: 2,
            applyUpdateValidation: false,
            mergeForUpdate: false,
          }
        );
        await parentRepo.updateAll(
          order.map(
            (id, i) =>
              new BulkParent({
                id,
                name: `bulk-${id}`,
                child: childById.get(
                  ["c2", "c1", "c3"][i]
                ) as BulkChild,
              })
          ),
          ctx
        );
        await waitFor(
          () =>
            events.filter(
              (e) =>
                e.model === Metadata.constr(BulkParent as any) &&
                e.operation === OperationKeys.UPDATE &&
                !Array.isArray(e.id)
            ).length >= order.length
        );
        const parentEvents = events.filter(
          (e) =>
            e.model === Metadata.constr(BulkParent as any) &&
            e.operation === OperationKeys.UPDATE &&
            !Array.isArray(e.id)
        );
        expect(parentEvents.map((e) => String(e.id))).toEqual(order);

        // serial reference via single updates
        await seedChildrenAndParents(childRepo, parentRepo, childById);
        events.length = 0;
        for (const id of order) {
          const cid = id === "p1" ? "c1" : id === "p2" ? "c2" : "c3";
          await parentRepo.update(
            new BulkParent({
              id,
              name: `bulk-${id}`,
              child: childById.get(cid) as BulkChild,
            }),
            await makeContext(OperationKeys.UPDATE, BulkParent, {
              applyUpdateValidation: false,
              mergeForUpdate: false,
            })
          );
        }
        await waitFor(
          () =>
            events.filter(
              (e) =>
                e.model === Metadata.constr(BulkParent as any) &&
                e.operation === OperationKeys.UPDATE &&
                !Array.isArray(e.id)
            ).length >= order.length
        );
        const serialParentEvents = events.filter(
          (e) =>
            e.model === Metadata.constr(BulkParent as any) &&
            e.operation === OperationKeys.UPDATE &&
            !Array.isArray(e.id)
        );
        expect(serialParentEvents.map((e) => String(e.id))).toEqual(order);
      } finally {
        unobserve();
        await flush(50);
      }
    });

    it("deleteAll preserves PKs, emits per-id delete events and rolls back on failure", async () => {
      await seedPlain([
        { id: "1", name: "one" },
        { id: "2", name: "two" },
        { id: "3", name: "three" },
      ]);
      const events: ObservedEvent[] = [];
      const observer: Observer = {
        refresh: (model: any, operation: any, id: any, payload: any) => {
          events.push({ model, operation, id, payload });
          return Promise.resolve();
        },
      };
      const unobserve = plainRepo.observe(observer);
      await flush(150);
      events.length = 0;
      try {
        const deleted = await plainRepo.deleteAll(["3", "1"] as any[]);
        const deletedById = new Map(deleted.map((m) => [m.id, m.name]));
        expect(Array.from(deletedById.keys()).sort()).toEqual(["1", "3"]);
        expect(deletedById.get("1")).toBe("one");
        expect(deletedById.get("3")).toBe("three");
        await waitFor(
          () =>
            events.filter(
              (e) =>
                e.operation === OperationKeys.DELETE &&
                !Array.isArray(e.id)
            ).length >= 2
        );
        const deletes = events.filter(
          (e) =>
            e.operation === OperationKeys.DELETE && !Array.isArray(e.id)
        );
        expect(deletes.map((e) => String(e.id)).sort()).toEqual(["1", "3"]);
        await expect(plainRepo.read("1")).rejects.toBeInstanceOf(
          NotFoundError
        );
        await expect(plainRepo.read("3")).rejects.toBeInstanceOf(
          NotFoundError
        );
      } finally {
        unobserve();
        await flush(50);
      }

      // rollback of a partially executed deleteAll when one row cannot be deleted
      await plainRepo.deleteAll(["2"] as any[]);
      await seedPlain([
        { id: "1", name: "r1" },
        { id: "2", name: "r2" },
        { id: "3", name: "r3" },
      ]);
      await harness.installDeleteGuard("2");
      try {
        await expect(
          plainRepo.deleteAll(["1", "2", "3"] as any[])
        ).rejects.toBeDefined();
        const rows = await plainRepo.readAll(["1", "2", "3"] as any[]);
        expect(rows.map((r) => r.id).sort()).toEqual(["1", "2", "3"]);
      } finally {
        await harness.removeDeleteGuard();
      }
    });

    it("empty inputs return [] and length mismatches raise the core errors", async () => {
      expect(
        await plainRepo.createAll([])
      ).toEqual([]);
      expect(
        await plainRepo.updateAll([])
      ).toEqual([]);
      expect(
        await plainRepo.deleteAll([])
      ).toEqual([]);
      const ctx = await makeContext(
        BulkCrudOperationKeys.UPDATE_ALL,
        BulkPlain,
        { bulkChunkSize: 2 }
      );
      await expect(
        adapter.updateAll(
          BulkPlain,
          ["1"],
          [],
          ctx
        )
      ).rejects.toBeInstanceOf(InternalError);
    });
  });
}

async function seedChildrenAndParents(
  childRepo: TypeORMRepository<BulkChild>,
  parentRepo: TypeORMRepository<BulkParent>,
  childById: Map<string, BulkChild>
): Promise<void> {
  for (const id of ["p1", "p2", "p3"]) {
    const cid = id === "p1" ? "c1" : id === "p2" ? "c2" : "c3";
    await parentRepo.update(
      new BulkParent({
        id,
        name: `old-${id}`,
        child: childById.get(cid) as BulkChild,
      }),
      await makeContext(OperationKeys.UPDATE, BulkParent, {
        applyUpdateValidation: false,
        mergeForUpdate: false,
      })
    );
  }
  void childRepo;
}

