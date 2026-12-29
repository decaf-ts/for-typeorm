import { it } from "@decaf-ts/for-testing";
import { Client } from "pg";
import mysql from "mysql2/promise";
import { DataSource, DataSourceOptions } from "typeorm";

import {
  Adapter,
  cacheModelForPopulate,
  Cascade,
  column,
  Context,
  getPopulateKey,
  manyToOne,
  manyToOneOnUpdate,
  oneToMany,
  oneToOne,
  oneToOneOnUpdate,
  pk,
  populate,
  Repository,
  table,
} from "@decaf-ts/core";
import { uses } from "@decaf-ts/decoration";
import {
  model,
  Model,
  ModelArg,
  required,
} from "@decaf-ts/decorator-validation";
import { NotFoundError, OperationKeys } from "@decaf-ts/db-decorators";

import { TypeORMAdapter } from "../../src/TypeORMAdapter";
import { TypeORMFlavour } from "../../src/constants";
import { TypeORMBaseModel } from "./baseModel";

/**
 * Relation cascade delegation evidence for for-typeorm on a rebuilt, fixed
 * @decaf-ts/core (SAA-2417 / SAA-2419 / SAA-2426).
 *
 * Covers, on both PostgreSQL and MySQL:
 * 1. a cascade update that removes one child (failsafe removal + cache eviction)
 * 2. same-context populate only returns the retained child
 * 3. the retained child is served from cacheForPopulate without an adapter read
 * 4. a failed delete propagates and leaves the populate cache intact
 * 5. single-relation null-vs-undefined semantics for @oneToOne and @manyToOne,
 *    including observable cascade-update on the retained relation.
 *
 * It also records the real FK delete rule that each dialect creates, so the
 * parent SAA-2419 deliverable can distinguish DB delegation from decaf
 * `cascadeDelete` -> repository `deleteAll`.
 *
 * Test-only file: no adapter source is modified. The core build under
 * node_modules is the fixed SAA-2417 copy and is never touched here.
 */

@uses(TypeORMFlavour)
@table("tst_relcascade_child")
@model()
class RcChild extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @manyToOne(
    () => RcParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: RcParent | string;

  constructor(arg?: ModelArg<RcChild>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_relcascade_parent")
@model()
class RcParent extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @oneToMany(
    () => RcChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children?: (RcChild | string)[];

  constructor(arg?: ModelArg<RcParent>) {
    super(arg);
  }
}

/**
 * Distinct parent/child model used only for the parent-delete delegation
 * evidence. The child FK carries Cascade.CASCADE on delete, and the parent
 * eager-loads children so decaf's oneToManyOnDelete can act.
 */
@uses(TypeORMFlavour)
@table("tst_relcascade_del_child")
@model()
class RcDelChild extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @required()
  @manyToOne(
    () => RcDelParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: RcDelParent | string;

  constructor(arg?: ModelArg<RcDelChild>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_relcascade_del_parent")
@model()
class RcDelParent extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @oneToMany(
    () => RcDelChild,
    { update: Cascade.NONE, delete: Cascade.CASCADE },
    true
  )
  children?: (RcDelChild | string)[];

  constructor(arg?: ModelArg<RcDelParent>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_relcascade_image")
@model()
class RcImage extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("content")
  @required()
  content!: string;

  constructor(arg?: ModelArg<RcImage>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_relcascade_owner")
@model()
class RcOwner extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  constructor(arg?: ModelArg<RcOwner>) {
    super(arg);
  }
}

/**
 * Single-relation model for SAA-2417 null-vs-undefined. `populate: true` makes
 * the adapter eager-load both relations, so an omitted (`undefined`) update
 * hands the core handler an instantiated related model and the retained
 * `createOrUpdate` path runs observably (the related row's @version advances).
 */
@uses(TypeORMFlavour)
@table("tst_relcascade_single")
@model()
class RcSingleParent extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @oneToOne(
    () => RcImage,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  single?: RcImage | string;

  @manyToOne(
    () => RcOwner,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  many?: RcOwner | string;

  constructor(arg?: ModelArg<RcSingleParent>) {
    super(arg);
  }
}

const admin = "alfred";
const adminPassword = "password";
const pgDbName = "rel_cascade_pg_db";
const pgUser = "rel_cascade_pg_user";
const pgUserPassword = "password";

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

const pgAdminConfig: DataSourceOptions = {
  type: "postgres",
  username: admin,
  password: adminPassword,
  database: "alfred",
  host: "localhost",
  port: 5432,
  ssl: false,
};

const MODELS = [
  RcParent,
  RcChild,
  RcDelParent,
  RcDelChild,
  RcImage,
  RcOwner,
  RcSingleParent,
];

jest.setTimeout(600000);

Model.setBuilder(Model.fromModel);

let seq = 0;
const uid = (prefix: string) => `${prefix}-${++seq}`;

function parent(id: string, children?: (RcChild | string)[]): RcParent {
  return new RcParent({ id, name: `parent-${id}`, children } as any);
}

function child(id: string): RcChild {
  return new RcChild({ id, name: `child-${id}` } as any);
}

function delParent(
  id: string,
  children?: (RcDelChild | string)[]
): RcDelParent {
  return new RcDelParent({ id, name: `del-parent-${id}`, children } as any);
}

function delChild(id: string, parentId: string): RcDelChild {
  return new RcDelChild({
    id,
    name: `del-child-${id}`,
    parent: parentId,
  } as any);
}

function singleParent(
  id: string,
  extra: Partial<Record<keyof RcSingleParent, any>> = {}
): RcSingleParent {
  return new RcSingleParent({ id, name: `single-${id}`, ...extra } as any);
}

const confdeltypeMap: Record<string, string> = {
  n: "SET NULL",
  c: "CASCADE",
  a: "NO ACTION",
  r: "RESTRICT",
  d: "SET DEFAULT",
};

interface DialectHarness {
  name: "postgres" | "mysql";
  adapter: TypeORMAdapter;
  cleanup: () => Promise<void>;
  childForeignKeyRule: (table: string) => Promise<string | undefined>;
  dropParentRow: (table: string, id: string) => Promise<number>;
  childRow: (table: string, id: string) => Promise<any | undefined>;
}

describe("TypeORM relation-cascade delegation (Postgres + MySQL)", () => {
  const runDialectSuite = (
    dialect: "postgres" | "mysql",
    createHarness: () => Promise<DialectHarness>
  ) => {
    describe(`${dialect}`, () => {
      let harness: DialectHarness;
      let adapter: TypeORMAdapter;
      let parents: Repository<RcParent, TypeORMAdapter>;
      let children: Repository<RcChild, TypeORMAdapter>;
      let delParents: Repository<RcDelParent, TypeORMAdapter>;
      let delChildren: Repository<RcDelChild, TypeORMAdapter>;
      let singles: Repository<RcSingleParent, TypeORMAdapter>;
      let images: Repository<RcImage, TypeORMAdapter>;
      let owners: Repository<RcOwner, TypeORMAdapter>;

      beforeAll(async () => {
        harness = await createHarness();
        adapter = harness.adapter;
        parents = Repository.forModel(RcParent, adapter.alias);
        children = Repository.forModel(RcChild, adapter.alias);
        delParents = Repository.forModel(RcDelParent, adapter.alias);
        delChildren = Repository.forModel(RcDelChild, adapter.alias);
        singles = Repository.forModel(RcSingleParent, adapter.alias);
        images = Repository.forModel(RcImage, adapter.alias);
        owners = Repository.forModel(RcOwner, adapter.alias);
      }, 600000);

      afterAll(async () => {
        if (harness) await harness.cleanup();
      }, 600000);

      const updateContext = async (model: any) =>
        (await Context.from(
          OperationKeys.UPDATE,
          { cacheForPopulate: {} },
          model
        )) as Context<any>;

      const seedCache = async (
        ctx: Context<any>,
        owner: any,
        key: string,
        id: string,
        value: any
      ) => {
        if (!ctx.getOrUndefined("cacheForPopulate"))
          ctx.accumulate({ cacheForPopulate: {} });
        await cacheModelForPopulate(ctx, owner, key as any, id, value);
      };

      const seedPair = async () => {
        const pid = uid("p");
        const retainedId = uid("c");
        const removedId = uid("c");
        const created = await parents.create(
          parent(pid, [child(retainedId), child(removedId)] as any)
        );
        return { pid, retainedId, removedId, created };
      };

      it("1. cascade update removes one child and evicts only its populate entry", async () => {
        const { pid, retainedId, removedId, created } = await seedPair();
        const ctx = await updateContext(RcParent);
        await seedCache(ctx, created, "children", retainedId, {
          id: retainedId,
          name: "retained",
        });
        await seedCache(ctx, created, "children", removedId, {
          id: removedId,
          name: "removed",
        });

        const retainedKey = getPopulateKey(
          RcParent.name,
          "children",
          retainedId
        );
        const removedKey = getPopulateKey(RcParent.name, "children", removedId);
        const cacheBefore = ctx.get("cacheForPopulate") as Record<string, any>;
        expect(cacheBefore[retainedKey]).toBeDefined();
        expect(cacheBefore[removedKey]).toBeDefined();

        const deleteSpy = jest.spyOn(TypeORMAdapter.prototype, "deleteAll");
        // eslint-disable-next-line no-useless-assignment
        let deleteCalls: any[] = [];
        try {
          await parents.update(parent(pid, [retainedId] as any), ctx);
          deleteCalls = deleteSpy.mock.calls.slice();
        } finally {
          deleteSpy.mockRestore();
        }

        // Removal came from decaf cascadeDelete -> repository deleteAll, not
        // from the physical FK (which is SET NULL and only fires on row delete).
        const cascadeCall = deleteCalls.find((call) => {
          const ids = call[1] as unknown as any[];
          return Array.isArray(ids) && ids.includes(removedId);
        });
        expect(cascadeCall).toBeDefined();

        const fkRule = await harness.childForeignKeyRule(
          "tst_relcascade_child"
        );
        expect(fkRule).toBe("SET NULL");

        await expect(children.read(removedId)).rejects.toBeInstanceOf(
          NotFoundError
        );
        await expect(children.read(retainedId)).resolves.toBeDefined();
        const cacheAfter = ctx.get("cacheForPopulate") as Record<string, any>;
        expect(cacheAfter[removedKey]).toBeUndefined();
        expect(cacheAfter[retainedKey]).toBeDefined();
      }, 600000);

      it("2. same-context populate returns only the retained child", async () => {
        const { pid, retainedId, removedId, created } = await seedPair();
        const ctx = await updateContext(RcParent);
        await seedCache(ctx, created, "children", retainedId, {
          id: retainedId,
          name: "retained",
        });
        await seedCache(ctx, created, "children", removedId, {
          id: removedId,
          name: "removed",
        });

        await parents.update(parent(pid, [retainedId] as any), ctx);

        const relationMeta = Model.relations(RcParent, "children") as any;
        const probe = parent(pid, [retainedId] as any);
        await populate.call(parents, ctx, relationMeta, "children", probe);
        const ids = (probe.children ?? []).map((c: any) => `${c.id ?? c}`);
        expect(ids).toEqual([retainedId]);
        expect(ids).not.toContain(removedId);

        const cacheAfter = ctx.get("cacheForPopulate") as Record<string, any>;
        expect(
          cacheAfter[getPopulateKey(RcParent.name, "children", removedId)]
        ).toBeUndefined();
      }, 600000);

      it("3. retained child is cache-served without an adapter read", async () => {
        const { pid, retainedId, removedId, created } = await seedPair();
        const ctx = await updateContext(RcParent);
        await seedCache(ctx, created, "children", retainedId, {
          id: retainedId,
          name: "retained",
        });
        await seedCache(ctx, created, "children", removedId, {
          id: removedId,
          name: "removed",
        });

        await parents.update(parent(pid, [retainedId] as any), ctx);

        const cached = (ctx.get("cacheForPopulate") as Record<string, any>)[
          getPopulateKey(RcParent.name, "children", retainedId)
        ];
        expect(cached).toBeDefined();

        const readSpy = jest.spyOn(TypeORMAdapter.prototype, "read");
        try {
          const relationMeta = Model.relations(RcParent, "children") as any;
          const probe = parent(pid, [retainedId] as any);
          await populate.call(parents, ctx, relationMeta, "children", probe);
          expect((probe.children ?? []).length).toBe(1);
          expect((probe.children ?? [])[0]).toBe(cached);
          expect(readSpy).not.toHaveBeenCalled();
        } finally {
          readSpy.mockRestore();
        }
      }, 600000);

      it("4. a failed cascade delete propagates and leaves the cache intact", async () => {
        const { pid, retainedId, removedId, created } = await seedPair();
        const ctx = await updateContext(RcParent);
        await seedCache(ctx, created, "children", retainedId, {
          id: retainedId,
          name: "retained",
        });
        await seedCache(ctx, created, "children", removedId, {
          id: removedId,
          name: "removed",
        });
        const retainedKey = getPopulateKey(
          RcParent.name,
          "children",
          retainedId
        );
        const removedKey = getPopulateKey(RcParent.name, "children", removedId);

        const deleteSpy = jest
          .spyOn(TypeORMAdapter.prototype, "deleteAll")
          .mockRejectedValueOnce(new Error("forced cascade delete failure"));
        try {
          await expect(
            parents.update(parent(pid, [retainedId] as any), ctx)
          ).rejects.toBeDefined();
        } finally {
          deleteSpy.mockRestore();
        }

        const cacheAfter = ctx.get("cacheForPopulate") as Record<string, any>;
        expect(cacheAfter[removedKey]).toBeDefined();
        expect(cacheAfter[retainedKey]).toBeDefined();
        await expect(children.read(retainedId)).resolves.toBeDefined();
        await expect(children.read(removedId)).resolves.toBeDefined();
      }, 600000);

      it("5a. oneToOne null clears the FK and cascade-deletes the unlinked row", async () => {
        const pid = uid("p");
        const imageId = uid("img");
        await images.create(
          new RcImage({ id: imageId, content: "image" } as any)
        );
        await singles.create(singleParent(pid, { single: imageId }));

        const before = await images.read(imageId);
        expect(typeof before.version).toBe("number");

        await singles.update(singleParent(pid, { single: null }));

        const read = await singles.read(pid);
        expect((read.single as any) ?? undefined).toBeUndefined();
        // delete cascade on the relation requires removing the unlinked row.
        await expect(images.read(imageId)).rejects.toBeInstanceOf(
          NotFoundError
        );
      }, 600000);

      it("5b. oneToOne undefined preserves the relation and runs cascade update", async () => {
        const pid = uid("p");
        const imageId = uid("img");
        await images.create(
          new RcImage({ id: imageId, content: "image" } as any)
        );
        await singles.create(singleParent(pid, { single: imageId }));

        await singles.update(singleParent(pid, { single: undefined }));

        const read = await singles.read(pid);
        const readImageId =
          typeof read.single === "object" && read.single
            ? `${(read.single as any).id}`
            : `${read.single}`;
        expect(readImageId).toBe(imageId);

        // Observable proof that cascade.update === CASCADE ran on the retained
        // relation: drive the core retain path with the eager-loaded old model
        // through the real TypeORM repository and assert the related row is
        // written (repository update invoked for RcImage). for-typeorm's own
        // flavoured decorators delegate relation persistence to TypeORM, so the
        // SAA-2417 core handler is exercised directly on a TypeORM repository.
        const oldModel = await singles.read(pid);
        const retained = singleParent(pid, { single: undefined });
        const cascadeCtx = await updateContext(RcSingleParent);
        const singleMeta = Model.relations(RcSingleParent, "single") as any;
        const updateSpy = jest.spyOn(TypeORMAdapter.prototype, "update");
        // eslint-disable-next-line no-useless-assignment
        let updateCalls: any[] = [];
        try {
          await oneToOneOnUpdate.call(
            singles,
            cascadeCtx,
            singleMeta,
            "single" as any,
            retained,
            oldModel
          );
          updateCalls = updateSpy.mock.calls.slice();
        } finally {
          updateSpy.mockRestore();
        }
        expect(`${retained.single}`).toBe(imageId);
        expect(
          updateCalls.some((call) => (call[0] as any)?.name === "RcImage")
        ).toBe(true);
      }, 600000);

      it("5c. manyToOne null clears the FK but retains the unlinked row", async () => {
        const pid = uid("p");
        const ownerId = uid("own");
        await owners.create(new RcOwner({ id: ownerId, name: "owner" } as any));
        await singles.create(singleParent(pid, { many: ownerId }));

        await singles.update(singleParent(pid, { many: null }));

        const read = await singles.read(pid);
        expect((read.many as any) ?? undefined).toBeUndefined();
        // @manyToOne has no update-time cascadeDelete: the owner row survives.
        await expect(owners.read(ownerId)).resolves.toBeDefined();
      }, 600000);

      it("5d. manyToOne undefined preserves the relation and runs cascade update", async () => {
        const pid = uid("p");
        const ownerId = uid("own");
        await owners.create(new RcOwner({ id: ownerId, name: "owner" } as any));
        await singles.create(singleParent(pid, { many: ownerId }));

        await singles.update(singleParent(pid, { many: undefined }));

        const read = await singles.read(pid);
        const readOwnerId =
          typeof read.many === "object" && read.many
            ? `${(read.many as any).id}`
            : `${read.many}`;
        expect(readOwnerId).toBe(ownerId);

        const oldModel = await singles.read(pid);
        const retained = singleParent(pid, { many: undefined });
        const cascadeCtx = await updateContext(RcSingleParent);
        const manyMeta = Model.relations(RcSingleParent, "many") as any;
        const updateSpy = jest.spyOn(TypeORMAdapter.prototype, "update");
        try {
          await manyToOneOnUpdate.call(
            singles,
            cascadeCtx,
            manyMeta,
            "many" as any,
            retained,
            oldModel
          );
          const updateCalls = updateSpy.mock.calls.slice();
          expect(`${retained.many}`).toBe(ownerId);
          expect(
            updateCalls.some((call) => (call[0] as any)?.name === "RcOwner")
          ).toBe(true);
        } finally {
          updateSpy.mockRestore();
        }
      }, 600000);

      it("delegation: parent delete removes eager children through decaf deleteAll, and the FK rule is recorded", async () => {
        const pid = uid("dp");
        const c1 = uid("dc");
        const c2 = uid("dc");
        await delParents.create(
          delParent(pid, [delChild(c1, pid), delChild(c2, pid)] as any)
        );

        const fkRule = await harness.childForeignKeyRule(
          "tst_relcascade_del_child"
        );
        // for-typeorm maps the relation to a nullable owner FK; the physical
        // rule is SET NULL on both dialects (never DB ON DELETE CASCADE).
        expect(fkRule).toBe("SET NULL");

        const deleteSpy = jest.spyOn(TypeORMAdapter.prototype, "deleteAll");
        try {
          await delParents.delete(pid);
          const deleteCalls = deleteSpy.mock.calls.slice();
          const cascadeCall = deleteCalls.find((call) => {
            const ids = call[1] as unknown as any[];
            return Array.isArray(ids) && ids.includes(c1) && ids.includes(c2);
          });
          expect(cascadeCall).toBeDefined();
        } finally {
          deleteSpy.mockRestore();
        }

        await expect(delChildren.read(c1)).rejects.toBeInstanceOf(
          NotFoundError
        );
        await expect(delChildren.read(c2)).rejects.toBeInstanceOf(
          NotFoundError
        );
      }, 600000);

      it("delegation: a raw parent-row delete proves the physical FK is SET NULL", async () => {
        const pid = uid("dp");
        const c1 = uid("dc");
        await delParents.create(delParent(pid, [delChild(c1, pid)] as any));

        const removed = await harness.dropParentRow(
          "tst_relcascade_del_parent",
          pid
        );
        expect(removed).toBe(1);

        const row = await harness.childRow("tst_relcascade_del_child", c1);
        // SET NULL keeps the child row; only its FK is cleared.
        expect(row).toBeDefined();
        expect(row.parentId ?? row.parent ?? null).toBeNull();
      }, 600000);
    });
  };

  runDialectSuite("postgres", async () => {
    let adminCon: DataSource | undefined;

    adminCon = await TypeORMAdapter.connect(pgAdminConfig);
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
    adminCon = await TypeORMAdapter.connect(
      Object.assign({}, pgAdminConfig, { database: pgDbName })
    );
    await TypeORMAdapter.createUser(adminCon, pgDbName, pgUser, pgUserPassword);
    await TypeORMAdapter.createNotifyFunction(adminCon, pgUser);
    await adminCon.destroy();

    const config: DataSourceOptions = {
      type: "postgres",
      host: "localhost",
      port: 5432,
      username: pgUser,
      password: pgUserPassword,
      database: pgDbName,
      synchronize: true,
      logging: false,
    };
    const adapter = new TypeORMAdapter(config);
    await adapter.initialize();
    const pgCon = new Client({
      host: "localhost",
      port: 5432,
      user: pgUser,
      password: pgUserPassword,
      database: pgDbName,
    });
    await pgCon.connect();

    const client = pgCon;
    return {
      name: "postgres" as const,
      adapter,
      cleanup: async () => {
        if (client) await client.end().catch(() => undefined);
        try {
          await adapter?.shutdown();
        } catch {
          // adapter may not have initialised if beforeAll failed
        }
        if (adapter) Adapter.unregister(adapter.alias);
        (Repository as any)._cache = {};
        const con = await TypeORMAdapter.connect(pgAdminConfig);
        await TypeORMAdapter.deleteDatabase(con, pgDbName, pgUser);
        await TypeORMAdapter.deleteUser(con, pgUser, admin);
        await con.destroy();
      },
      childForeignKeyRule: async (tableName: string) => {
        const { rows } = await client.query(
          `SELECT c.confdeltype AS rule
             FROM pg_constraint c
             JOIN pg_class cl ON cl.oid = c.conrelid
             JOIN pg_namespace n ON n.oid = cl.relnamespace
            WHERE c.contype = 'f' AND cl.relname = $1 AND n.nspname = 'public'`,
          [tableName]
        );
        const raw = rows[0]?.rule;

        console.log(
          `[SAA-2426][fk] postgres ${tableName}: confdeltype=${raw} (${confdeltypeMap[raw]})`
        );
        return confdeltypeMap[raw];
      },
      dropParentRow: async (tableName: string, id: string) => {
        const res = await client.query(
          `DELETE FROM "${tableName}" WHERE "id" = $1`,
          [id]
        );
        return res.rowCount ?? 0;
      },
      childRow: async (tableName: string, id: string) => {
        const res = await client.query(
          `SELECT * FROM "${tableName}" WHERE "id" = $1`,
          [id]
        );
        return res.rows[0];
      },
    };
  });

  runDialectSuite("mysql", async () => {
    const adapter = new TypeORMAdapter(mysqlConfig);
    await adapter.initialize();
    const con = await mysql.createConnection({
      host: process.env.MYSQL_HOST || "localhost",
      port: Number(process.env.MYSQL_PORT || 3306),
      user: admin,
      password: adminPassword,
      database: "alfred",
    });

    const mysqlTables = MODELS.map((m) => Model.tableName(m));

    const dropAll = async () => {
      await con.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const table of mysqlTables) {
        await con.query(`DROP TABLE IF EXISTS \`${table}\``);
      }
      await con.query("SET FOREIGN_KEY_CHECKS = 1");
    };

    return {
      name: "mysql" as const,
      adapter,
      cleanup: async () => {
        try {
          await adapter.shutdown();
        } catch {
          // adapter may not have initialised
        }
        Adapter.unregister(adapter.alias);
        (Repository as any)._cache = {};
        try {
          await dropAll();
        } finally {
          await con.end().catch(() => undefined);
        }
      },
      childForeignKeyRule: async (tableName: string) => {
        const [rows] = await con.query(
          "SELECT DELETE_RULE AS rule FROM information_schema.REFERENTIAL_CONSTRAINTS " +
            "WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ?",
          [tableName]
        );
        const first = (rows as any[])[0];
        const rule = first?.rule ?? first?.DELETE_RULE;

        console.log(`[SAA-2426][fk] mysql ${tableName}: DELETE_RULE=${rule}`);
        return rule;
      },
      dropParentRow: async (tableName: string, id: string) => {
        const [res] = await con.query(
          `DELETE FROM \`${tableName}\` WHERE \`id\` = ?`,
          [id]
        );
        return (res as any).affectedRows ?? 0;
      },
      childRow: async (tableName: string, id: string) => {
        const [rows] = await con.query(
          `SELECT * FROM \`${tableName}\` WHERE \`id\` = ?`,
          [id]
        );
        return (rows as any[])[0];
      },
    };
  });
});
