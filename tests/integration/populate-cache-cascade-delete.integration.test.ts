import { it } from "@decaf-ts/for-testing";
import { Client } from "pg";
import { DataSource, DataSourceOptions } from "typeorm";

import {
  cacheModelForPopulate,
  Cascade,
  column,
  Context,
  getPopulateKey,
  manyToMany,
  manyToOne,
  oneToMany,
  pk,
  populate,
  Repository,
  table,
} from "@decaf-ts/core";
import { uses } from "@decaf-ts/decoration";
import { model, Model, ModelArg, required } from "@decaf-ts/decorator-validation";
import {
  NotFoundError,
  OperationKeys,
} from "@decaf-ts/db-decorators";

import { TypeORMAdapter } from "../../src/TypeORMAdapter";
import { TypeORMFlavour } from "../../src/constants";
import { TypeORMBaseModel } from "./baseModel";

/**
 * Regression coverage for the core populate-cache invalidation fix (SAA-2361)
 * exercised through the TypeORM flavour:
 *
 * - The for-typeorm relation decorators replace the core ones, so the adapter
 *   never seeds `context.cacheForPopulate` on its own.
 * - `cascadeDelete` must still evict a removed child's populate entry when the
 *   entry was seeded explicitly, but only after the delete succeeds.
 * - A parent *update* removes children with an explicit decaf `deleteAll`, not
 *   with the Postgres FK `ON DELETE CASCADE` (that only fires on row delete).
 *
 * A second block introspects `pg_catalog` so the decaf relation declaration and
 * its cascade metadata are verified against the actual PostgreSQL schema. The
 * checks read the database alone (no model metadata) wherever possible.
 */

@uses(TypeORMFlavour)
@table("tst_popcache_keep_child")
@model()
class PopKeepChild extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @manyToOne(
    () => PopParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: PopParent | string;

  constructor(arg?: ModelArg<PopKeepChild>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_popcache_child")
@model()
class PopChild extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @manyToOne(
    () => PopParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: PopParent | string;

  constructor(arg?: ModelArg<PopChild>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_popcache_tag")
@model()
class PopTag extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  constructor(arg?: ModelArg<PopTag>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_popcache_parent")
@model()
class PopParent extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @oneToMany(
    () => PopChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children?: (PopChild | string)[];

  @oneToMany(
    () => PopKeepChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  keepChildren?: (PopKeepChild | string)[];

  @manyToMany(
    () => PopTag,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  tags?: (PopTag | string)[];

  constructor(arg?: ModelArg<PopParent>) {
    super(arg);
  }
}

const admin = "alfred";
const admin_password = "password";
const user = "popcache_user";
const user_password = "password";
const dbHost = "localhost";
const dbName = "popcache_db";

const config: DataSourceOptions = {
  type: "postgres",
  username: admin,
  password: admin_password,
  database: "alfred",
  host: dbHost,
  port: 5432,
  ssl: false,
};

const typeOrmCfg: DataSourceOptions = {
  type: "postgres",
  host: dbHost,
  port: 5432,
  username: user,
  password: user_password,
  database: dbName,
  synchronize: true,
  logging: false,
};

jest.setTimeout(500000);

Model.setBuilder(Model.fromModel);

let con: DataSource;
let adapter: TypeORMAdapter;
let pg: Client;
let seq = 0;
const uid = (prefix: string) => `${prefix}-${++seq}`;

describe("TypeORM populate-cache cascade delete regression", () => {
  let repo: Repository<PopParent, TypeORMAdapter>;

  const childRepo = () =>
    Repository.forModel(PopChild, adapter.alias) as Repository<
      PopChild,
      TypeORMAdapter
    >;

  const tagRepo = () =>
    Repository.forModel(PopTag, adapter.alias) as Repository<
      PopTag,
      TypeORMAdapter
    >;

  beforeAll(async () => {
    con = await TypeORMAdapter.connect(config);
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
    await TypeORMAdapter.createDatabase(con, dbName);
    await con.destroy();
    con = await TypeORMAdapter.connect(
      Object.assign({}, config, { database: dbName })
    );
    await TypeORMAdapter.createUser(con, dbName, user, user_password);
    await TypeORMAdapter.createNotifyFunction(con, user);
    await con.destroy();
    con = undefined as unknown as DataSource;

    adapter = new TypeORMAdapter(typeOrmCfg);
    await adapter.initialize();
    repo = Repository.forModel<PopParent, TypeORMAdapter>(
      PopParent,
      adapter.alias
    );

    pg = new Client({
      host: dbHost,
      port: 5432,
      user,
      password: user_password,
      database: dbName,
    });
    await pg.connect();
  });

  afterAll(async () => {
    if (pg) await pg.end().catch(() => undefined);
    if (con) await con.destroy();
    try {
      await adapter?.shutdown();
    } catch {
      // The adapter may not have initialized if beforeAll failed.
    }
    con = await TypeORMAdapter.connect(config);
    await TypeORMAdapter.deleteDatabase(con, dbName, user);
    await TypeORMAdapter.deleteUser(con, user, admin);
    await con.destroy();
  });

  const seedParent = async () => {
    const pid = uid("p");
    const retainedId = uid("c");
    const removedId = uid("c");
    const created = await repo.create(
      new PopParent({
        id: pid,
        name: `parent-${pid}`,
        children: [
          new PopChild({ id: retainedId, name: `child-${retainedId}` }),
          new PopChild({ id: removedId, name: `child-${removedId}` }),
        ],
      })
    );
    return { pid, retainedId, removedId, created };
  };

  const updateContext = async () =>
    (await Context.from(
      OperationKeys.UPDATE,
      {},
      PopParent
    )) as Context<any>;

  const seedCache = async (
    ctx: Context<any>,
    parent: PopParent,
    id: string,
    value: any
  ) => {
    if (!ctx.getOrUndefined("cacheForPopulate"))
      ctx.accumulate({ cacheForPopulate: {} });
    await cacheModelForPopulate(ctx, parent, "children", id, value);
  };

  it("Case A: the adapter does not auto-seed cacheForPopulate on create", async () => {
    const ctx = (await Context.from(
      OperationKeys.CREATE,
      {},
      PopParent
    )) as Context<any>;
    const pid = uid("p");
    const created = await repo.create(
      new PopParent({
        id: pid,
        name: `parent-${pid}`,
        children: [
          new PopChild({ id: uid("c"), name: "child-a" }),
          new PopChild({ id: uid("c"), name: "child-b" }),
        ],
      }),
      ctx
    );

    expect(created.id).toBe(pid);
    const cache = ctx.getOrUndefined("cacheForPopulate");
    expect(cache === undefined || Object.keys(cache).length === 0).toBe(true);
  });

  it("Case B: cascade update evicts the removed child, keeps the retained one, and deletes via decaf deleteAll", async () => {
    const { pid, retainedId, removedId, created } = await seedParent();
    const ctx = await updateContext();
    await seedCache(ctx, created, retainedId, {
      id: retainedId,
      name: "retained",
    });
    await seedCache(ctx, created, removedId, { id: removedId, name: "removed" });

    const retainedKey = getPopulateKey(PopParent.name, "children", retainedId);
    const removedKey = getPopulateKey(PopParent.name, "children", removedId);
    const cacheBefore = ctx.get("cacheForPopulate") as Record<string, any>;
    expect(cacheBefore[retainedKey]).toBeDefined();
    expect(cacheBefore[removedKey]).toBeDefined();

    const deleteSpy = jest.spyOn(TypeORMAdapter.prototype, "deleteAll");
    try {
      await repo.update(
        new PopParent({ id: pid, children: [retainedId] } as any),
        ctx
      );

      const cascadeCall = deleteSpy.mock.calls.find((call) => {
        const ids = call[1] as unknown as any[];
        return Array.isArray(ids) && ids.includes(removedId);
      });
      expect(cascadeCall).toBeDefined();

      // The parent row still exists, so the row-level DB FK cascade cannot be
      // the mechanism that removed the child on this update.
      await expect(repo.read(pid)).resolves.toBeDefined();
      await expect(childRepo().read(removedId)).rejects.toBeInstanceOf(
        NotFoundError
      );
      await expect(childRepo().read(retainedId)).resolves.toBeDefined();

      const cacheAfter = ctx.get("cacheForPopulate") as Record<string, any>;
      expect(cacheAfter[removedKey]).toBeUndefined();
      expect(cacheAfter[retainedKey]).toBeDefined();
    } finally {
      deleteSpy.mockRestore();
    }
  });

  it("Case C: retained child is served from the populate cache without a repo read", async () => {
    const { pid, retainedId, removedId, created } = await seedParent();
    const ctx = await updateContext();
    await seedCache(ctx, created, retainedId, {
      id: retainedId,
      name: "retained",
    });
    await seedCache(ctx, created, removedId, { id: removedId, name: "removed" });

    await repo.update(
      new PopParent({ id: pid, children: [retainedId] } as any),
      ctx
    );

    const retainedKey = getPopulateKey(PopParent.name, "children", retainedId);
    expect(
      (ctx.get("cacheForPopulate") as Record<string, any>)[retainedKey]
    ).toBeDefined();

    const readSpy = jest.spyOn(TypeORMAdapter.prototype, "read");
    try {
      const relationMeta = Model.relations(
        PopParent,
        "children"
      ) as any;
      const probe = new PopParent({ id: pid, children: [retainedId] } as any);
      await populate.call(repo, ctx, relationMeta, "children", probe);

      expect((probe.children ?? []).length).toBe(1);
      expect(`${(probe.children ?? [])[0].id}`).toBe(retainedId);
      expect(readSpy).not.toHaveBeenCalled();
    } finally {
      readSpy.mockRestore();
    }
  });

  it("Case D: a failed cascade delete leaves the populate cache intact", async () => {
    const { pid, retainedId, removedId, created } = await seedParent();
    const ctx = await updateContext();
    await seedCache(ctx, created, retainedId, {
      id: retainedId,
      name: "retained",
    });
    await seedCache(ctx, created, removedId, { id: removedId, name: "removed" });

    const retainedKey = getPopulateKey(PopParent.name, "children", retainedId);
    const removedKey = getPopulateKey(PopParent.name, "children", removedId);

    const deleteSpy = jest
      .spyOn(TypeORMAdapter.prototype, "deleteAll")
      .mockRejectedValueOnce(new Error("forced cascade delete failure"));
    try {
      await expect(
        repo.update(
          new PopParent({ id: pid, children: [retainedId] } as any),
          ctx
        )
      ).rejects.toBeDefined();
    } finally {
      deleteSpy.mockRestore();
    }

    const cacheAfter = ctx.get("cacheForPopulate") as Record<string, any>;
    expect(cacheAfter[removedKey]).toBeDefined();
    expect(cacheAfter[retainedKey]).toBeDefined();
    // The failed delete must not have removed the row either.
    await expect(childRepo().read(removedId)).resolves.toBeDefined();
  });

  it("Case E: normal CRUD + relation populate never returns the deleted child", async () => {
    const { pid, retainedId, removedId } = await seedParent();

    const before = await repo.read(pid);
    expect((before.children ?? []).length).toBe(2);

    await repo.update(
      new PopParent({ id: pid, children: [retainedId] } as any)
    );

    const after = await repo.read(pid);
    const ids = (after.children ?? []).map((c: any) => `${c.id ?? c}`);
    expect(ids).toEqual([retainedId]);
    expect(ids).not.toContain(removedId);
  });

  it("Case E2: a fresh unseeded update leaves the populate cache empty (no stale read) and populate falls back to the repository", async () => {
    const { pid, retainedId, removedId } = await seedParent();
    const ctx = await updateContext();

    await repo.update(
      new PopParent({ id: pid, children: [retainedId] } as any),
      ctx
    );

    const cacheAfter = ctx.getOrUndefined("cacheForPopulate");
    expect(cacheAfter === undefined || Object.keys(cacheAfter).length === 0).toBe(
      true
    );
    const readAfter = await repo.read(pid);
    const ids = (readAfter.children ?? []).map((c: any) => `${c.id ?? c}`);
    expect(ids).toEqual([retainedId]);
    expect(ids).not.toContain(removedId);

    const relationMeta = Model.relations(PopParent, "children") as any;
    const probe = new PopParent({ id: pid, children: [retainedId] } as any);
    const readSpy = jest.spyOn(TypeORMAdapter.prototype, "read");
    try {
      await populate.call(repo, ctx, relationMeta, "children", probe);
      expect(readSpy).toHaveBeenCalled();
      expect(`${(probe.children ?? [])[0].id}`).toBe(retainedId);
    } finally {
      readSpy.mockRestore();
    }
  });

  it("Case F: decaf cascade delete of the parent removes its children", async () => {
    const { pid, retainedId, removedId } = await seedParent();

    await repo.delete(pid);

    await expect(repo.read(pid)).rejects.toBeInstanceOf(NotFoundError);
    await expect(childRepo().read(retainedId)).rejects.toBeInstanceOf(
      NotFoundError
    );
    await expect(childRepo().read(removedId)).rejects.toBeInstanceOf(
      NotFoundError
    );
  });

  describe("manyToMany cascade -> populate (junction)", () => {
    const seedParentTags = async () => {
      const pid = uid("p");
      const retainedId = uid("t");
      const removedId = uid("t");
      const created = await repo.create(
        new PopParent({
          id: pid,
          name: `parent-${pid}`,
          tags: [
            new PopTag({ id: retainedId, name: `tag-${retainedId}` }),
            new PopTag({ id: removedId, name: `tag-${removedId}` }),
          ],
        })
      );
      return { pid, retainedId, removedId, created };
    };

    const seedTagCache = async (
      ctx: Context<any>,
      parent: PopParent,
      id: string,
      value: any
    ) => {
      if (!ctx.getOrUndefined("cacheForPopulate"))
        ctx.accumulate({ cacheForPopulate: {} });
      await cacheModelForPopulate(ctx, parent, "tags", id, value);
    };

    const tagKey = (id: string) => getPopulateKey(PopParent.name, "tags", id);

    it("MT-A: cascade create persists both tags through the junction and reads them back", async () => {
      const { pid, retainedId, removedId } = await seedParentTags();
      const read = await repo.read(pid);
      const ids = (read.tags ?? []).map((t: any) => `${t.id ?? t}`);
      expect(ids.sort()).toEqual([retainedId, removedId].sort());
      await expect(tagRepo().read(retainedId)).resolves.toBeDefined();
      await expect(tagRepo().read(removedId)).resolves.toBeDefined();
    });

    it("MT-B: cascade update evicts the removed tag, keeps the retained one, and deletes via decaf deleteAll", async () => {
      const { pid, retainedId, removedId, created } = await seedParentTags();
      const ctx = await updateContext();
      await seedTagCache(ctx, created, retainedId, {
        id: retainedId,
        name: "retained",
      });
      await seedTagCache(ctx, created, removedId, {
        id: removedId,
        name: "removed",
      });

      const cacheBefore = ctx.get("cacheForPopulate") as Record<string, any>;
      expect(cacheBefore[tagKey(retainedId)]).toBeDefined();
      expect(cacheBefore[tagKey(removedId)]).toBeDefined();

      const deleteSpy = jest.spyOn(TypeORMAdapter.prototype, "deleteAll");
      try {
        await repo.update(
          new PopParent({ id: pid, tags: [retainedId] } as any),
          ctx
        );

        const cascadeCall = deleteSpy.mock.calls.find((call) => {
          const ids = call[1] as unknown as any[];
          return Array.isArray(ids) && ids.includes(removedId);
        });
        expect(cascadeCall).toBeDefined();

        await expect(repo.read(pid)).resolves.toBeDefined();
        await expect(tagRepo().read(removedId)).rejects.toBeInstanceOf(
          NotFoundError
        );
        await expect(tagRepo().read(retainedId)).resolves.toBeDefined();

        const cacheAfter = ctx.get("cacheForPopulate") as Record<string, any>;
        expect(cacheAfter[tagKey(removedId)]).toBeUndefined();
        expect(cacheAfter[tagKey(retainedId)]).toBeDefined();
      } finally {
        deleteSpy.mockRestore();
      }
    });

    it("MT-C: retained tag is served from the populate cache without a repo read (same context)", async () => {
      const { pid, retainedId, removedId, created } = await seedParentTags();
      const ctx = await updateContext();
      await seedTagCache(ctx, created, retainedId, {
        id: retainedId,
        name: "retained",
      });
      await seedTagCache(ctx, created, removedId, {
        id: removedId,
        name: "removed",
      });

      await repo.update(
        new PopParent({ id: pid, tags: [retainedId] } as any),
        ctx
      );

      expect(
        (ctx.get("cacheForPopulate") as Record<string, any>)[tagKey(retainedId)]
      ).toBeDefined();

      const readSpy = jest.spyOn(TypeORMAdapter.prototype, "read");
      try {
        const relationMeta = Model.relations(PopParent, "tags") as any;
        const probe = new PopParent({ id: pid, tags: [retainedId] } as any);
        await populate.call(repo, ctx, relationMeta, "tags", probe);

        expect((probe.tags ?? []).length).toBe(1);
        expect(`${(probe.tags ?? [])[0].id}`).toBe(retainedId);
        expect(readSpy).not.toHaveBeenCalled();
      } finally {
        readSpy.mockRestore();
      }
    });

    it("MT-D: decaf cascade delete of the parent removes its tags", async () => {
      const { pid, retainedId, removedId } = await seedParentTags();
      await repo.delete(pid);
      await expect(repo.read(pid)).rejects.toBeInstanceOf(NotFoundError);
      await expect(tagRepo().read(retainedId)).rejects.toBeInstanceOf(
        NotFoundError
      );
      await expect(tagRepo().read(removedId)).rejects.toBeInstanceOf(
        NotFoundError
      );
    });
  });

  describe("Postgres relation and cascade mapping (database catalog)", () => {
    type FkRow = {
      constraint_name: string;
      child_table: string;
      child_column: string;
      parent_table: string;
      parent_column: string;
      on_update: string;
      on_delete: string;
    };

    const foreignKeysFor = async (tableName: string): Promise<FkRow[]> => {
      const { rows } = await pg.query(
        `SELECT c.conname AS constraint_name,
                cl.relname AS child_table,
                a.attname AS child_column,
                pcl.relname AS parent_table,
                pa.attname AS parent_column,
                c.confupdtype AS on_update,
                c.confdeltype AS on_delete
           FROM pg_constraint c
           JOIN pg_class cl ON cl.oid = c.conrelid
           JOIN pg_namespace n ON n.oid = cl.relnamespace
           JOIN pg_class pcl ON pcl.oid = c.confrelid
           JOIN pg_attribute a
             ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
           JOIN pg_attribute pa
             ON pa.attrelid = c.confrelid AND pa.attnum = ANY (c.confkey)
          WHERE c.contype = 'f' AND cl.relname = $1 AND n.nspname = 'public'`,
        [tableName]
      );
      return rows as FkRow[];
    };

    const columnInfo = async (tableName: string, columnName: string) => {
      const { rows } = await pg.query(
        `SELECT column_name, data_type, udt_name, is_nullable
           FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
        [tableName, columnName]
      );
      return rows[0];
    };

    it("maps the decaf oneToMany/manyToOne pair onto a real Postgres FK on the child table", async () => {
      const fks = await foreignKeysFor("tst_popcache_child");
      expect(fks).toHaveLength(1);
      const fk = fks[0];
      expect(fk.parent_table).toBe("tst_popcache_parent");
      expect(fk.parent_column).toBe("id");
      expect(fk.child_column).toBeTruthy();

      const childColumn = await columnInfo(
        "tst_popcache_child",
        fk.child_column
      );
      const parentColumn = await columnInfo("tst_popcache_parent", "id");
      expect(childColumn).toBeDefined();
      expect(parentColumn).toBeDefined();
      expect(childColumn.data_type).toBe(parentColumn.data_type);
      expect(childColumn.udt_name).toBe(parentColumn.udt_name);

      // The oneToMany side is virtual: no FK lives on the parent table.
      const parentFks = await foreignKeysFor("tst_popcache_parent");
      expect(
        parentFks.filter((row) => row.parent_table === "tst_popcache_child")
      ).toHaveLength(0);
    });

    it("maps Cascade.CASCADE to ON UPDATE CASCADE / ON DELETE SET NULL in the Postgres FK", async () => {
      const cascadeMeta = Model.relations(PopParent, "children") as any;
      expect(cascadeMeta.cascade.update).toBe(Cascade.CASCADE);
      expect(cascadeMeta.cascade.delete).toBe(Cascade.CASCADE);

      // The FK lives on the child manyToOne side, and that side declares
      // Cascade.NONE on its own. The adapter (SAA-2387) reconciles the inverse
      // oneToMany's Cascade.CASCADE onto the owner FK, so the physical FK is
      // upgraded to the union of both sides while the declared child-side
      // cascade stays NONE. Assert both halves so this cannot silently regress
      // to NO ACTION and so the check is not satisfied by declaration alone.
      const childMeta = Model.relations(PopChild, "parent") as any;
      expect(childMeta.cascade.update).toBe(Cascade.NONE);
      expect(childMeta.cascade.delete).toBe(Cascade.NONE);

      const [cascadeFk] = await foreignKeysFor("tst_popcache_child");
      // confupdtype / confdeltype: c = CASCADE, a = NO ACTION, n = SET NULL.
      // Final behaviour: update CASCADE -> ON UPDATE CASCADE and delete
      // CASCADE -> ON DELETE SET NULL (the child row is kept when the parent
      // row is deleted).
      expect(cascadeFk.on_update).toBe("c");
      expect(cascadeFk.on_delete).toBe("n");
    });

    it("maps Cascade.NONE to NO ACTION in the Postgres FK", async () => {
      const keepMeta = Model.relations(PopParent, "keepChildren") as any;
      expect(keepMeta.cascade.update).toBe(Cascade.NONE);
      expect(keepMeta.cascade.delete).toBe(Cascade.NONE);
      const keepChildMeta = Model.relations(PopKeepChild, "parent") as any;
      expect(keepChildMeta.cascade.update).toBe(Cascade.NONE);
      expect(keepChildMeta.cascade.delete).toBe(Cascade.NONE);

      const [keepFk] = await foreignKeysFor("tst_popcache_keep_child");
      expect(keepFk).toBeDefined();
      expect(keepFk.parent_table).toBe("tst_popcache_parent");
      // Regression guard for SAA-2387: the adapter used to test
      // `cascade.delete` / `cascade.update` for truthiness. `Cascade.NONE` is
      // the string "none", which is truthy, so a NONE relation was emitted as
      // SET NULL / CASCADE. It now compares against Cascade.CASCADE, so an
      // all-NONE pair (no inverse CASCADE to reconcile) stays NO ACTION.
      expect(keepFk.on_update).toBe("a");
      expect(keepFk.on_delete).toBe("a");
    });

    it("keeps child rows on a raw parent-row delete because the Postgres FK is SET NULL, so DB delete is not the cascade mechanism (DB alone)", async () => {
      const { pid, retainedId, removedId } = await seedParent();
      const childIds = [retainedId, removedId];

      // Final adapter behaviour (SAA-2387 reconciliation): the child-side
      // manyToOne is Cascade.NONE but the inverse oneToMany is Cascade.CASCADE,
      // so the emitted owner FK is ON DELETE SET NULL, not NO ACTION.
      const [childFk] = await foreignKeysFor("tst_popcache_child");
      expect(childFk.on_update).toBe("c");
      expect(childFk.on_delete).toBe("n");

      const deleted = await pg.query(
        `DELETE FROM "tst_popcache_parent" WHERE "id" = $1`,
        [pid]
      );
      expect(deleted.rowCount).toBe(1);

      const remaining = await pg.query(
        `SELECT * FROM "tst_popcache_child" WHERE "id" = ANY($1::text[])`,
        [childIds]
      );
      // ON DELETE SET NULL: the child rows survive, only their FK is cleared.
      expect(remaining.rows).toHaveLength(2);
      for (const row of remaining.rows)
        expect(row.parentId === null || row.parentId === undefined).toBe(true);

      const parent = await pg.query(
        `SELECT "id" FROM "tst_popcache_parent" WHERE "id" = $1`,
        [pid]
      );
      expect(parent.rows).toHaveLength(0);
    });
  });
});
