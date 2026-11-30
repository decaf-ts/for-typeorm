import { it } from "@decaf-ts/for-testing";
import { DataSource, DataSourceOptions } from "typeorm";

import {
  Cascade,
  column,
  manyToOne,
  oneToMany,
  oneToOne,
  pk,
  Repository,
  table,
} from "@decaf-ts/core";
import { uses } from "@decaf-ts/decoration";
import { model, Model, ModelArg, required } from "@decaf-ts/decorator-validation";
import { NotFoundError } from "@decaf-ts/db-decorators";

import { TypeORMAdapter } from "../../src/TypeORMAdapter";
import { TypeORMFlavour } from "../../src/constants";
import { TypeORMBaseModel } from "./baseModel";

/**
 * Relation null/undefined semantics against a live Postgres instance.
 *
 * - oneToOne / manyToOne: `null` removes the value, `undefined` keeps it.
 * - oneToMany: `null` behaves like `[]`, `undefined` keeps the links, an array
 *   of pks replaces them.
 */

@uses(TypeORMFlavour)
@table("tst_null_rel_image")
@model()
class NullRelImage extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("content")
  @required()
  content!: string;

  constructor(arg?: ModelArg<NullRelImage>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_null_rel_owner")
@model()
class NullRelOwner extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  constructor(arg?: ModelArg<NullRelOwner>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_null_rel_child")
@model()
class NullRelChild extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @manyToOne(
    () => NullRelParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: NullRelParent | string;

  constructor(arg?: ModelArg<NullRelChild>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("tst_null_rel_parent")
@model()
class NullRelParent extends TypeORMBaseModel {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  @oneToOne(
    () => NullRelImage,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  single?: NullRelImage | string;

  @manyToOne(
    () => NullRelOwner,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  many?: NullRelOwner | string;

  @oneToMany(
    () => NullRelChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children?: (NullRelChild | string)[];

  constructor(arg?: ModelArg<NullRelParent>) {
    super(arg);
  }
}

const admin = "alfred";
const admin_password = "password";
const user = "null_rel_user";
const user_password = "password";
const dbHost = "localhost";
const dbName = "null_rel_db";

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
let seq = 0;
const uid = (prefix: string) => `${prefix}-${++seq}`;

const parent = (
  id: string,
  extra: Partial<Record<keyof NullRelParent, any>> = {}
) => new NullRelParent({ id, name: `parent-${id}`, ...extra } as any);

describe("TypeORM relation null/undefined semantics", () => {
  let repo: Repository<NullRelParent, TypeORMAdapter>;

  const imageRepo = () =>
    Repository.forModel(NullRelImage, adapter.alias) as Repository<
      NullRelImage,
      TypeORMAdapter
    >;
  const ownerRepo = () =>
    Repository.forModel(NullRelOwner, adapter.alias) as Repository<
      NullRelOwner,
      TypeORMAdapter
    >;
  const childRepo = () =>
    Repository.forModel(NullRelChild, adapter.alias) as Repository<
      NullRelChild,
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
    repo = Repository.forModel<NullRelParent, TypeORMAdapter>(
      NullRelParent,
      adapter.alias
    );
  });

  afterAll(async () => {
    if (con) await con.destroy();
    await adapter?.shutdown();
    con = await TypeORMAdapter.connect(config);
    await TypeORMAdapter.deleteDatabase(con, dbName, user);
    await TypeORMAdapter.deleteUser(con, user, admin);
    await con.destroy();
  });

  const createWithRelations = async () => {
    const pid = uid("p");
    const imageId = uid("img");
    const ownerId = uid("own");
    const childId = uid("ch");

    await imageRepo().create(new NullRelImage({ id: imageId, content: "img" }));
    await ownerRepo().create(new NullRelOwner({ id: ownerId, name: "owner" }));

    const created = await repo.create(
      parent(pid, {
        single: imageId,
        many: ownerId,
        children: [new NullRelChild({ id: childId, name: "child" })],
      })
    );
    expect(created.single).toBe(imageId);
    expect(created.many).toBe(ownerId);
    expect((created.children ?? []).length).toBe(1);
    return { pid, imageId, ownerId, childId };
  };

  it("oneToOne: null removes the value, undefined keeps it", async () => {
    const { pid, imageId } = await createWithRelations();

    await repo.update(parent(pid, { single: null }));
    expect((await repo.read(pid)).single ?? undefined).toBeUndefined();
    // cascade (both guards CASCADE): the removed related row is deleted.
    await expect(imageRepo().read(imageId)).rejects.toBeDefined();

    const { pid: pid2, imageId: imageId2 } = await createWithRelations();
    await repo.update(parent(pid2, { single: undefined }));
    expect((await repo.read(pid2)).single).toBe(imageId2);
    await expect(imageRepo().read(imageId2)).resolves.toBeDefined();
  });

  it("manyToOne: null removes the value, undefined keeps it", async () => {
    const { pid, ownerId } = await createWithRelations();

    await repo.update(parent(pid, { many: null }));
    expect((await repo.read(pid)).many ?? undefined).toBeUndefined();
    // core registers `cascadeDelete` on update only for oneToOne/oneToMany/
    // manyToMany: clearing a manyToOne removes the link but keeps the row.
    await expect(ownerRepo().read(ownerId)).resolves.toBeDefined();

    const { pid: pid2, ownerId: ownerId2 } = await createWithRelations();
    await repo.update(parent(pid2, { many: undefined }));
    expect((await repo.read(pid2)).many).toBe(ownerId2);
  });

  it("oneToMany: null behaves like [] and undefined keeps the links", async () => {
    const { pid, childId } = await createWithRelations();

    await repo.update(parent(pid, { children: null }));
    expect((await repo.read(pid)).children ?? []).toHaveLength(0);
    // cascade (both guards CASCADE): the removed child row is deleted.
    await expect(childRepo().read(childId)).rejects.toBeDefined();

    const { pid: pid2 } = await createWithRelations();
    await repo.update(parent(pid2, { children: undefined }));
    expect(((await repo.read(pid2)).children ?? []).length).toBe(1);
  });

  it("oneToMany: an array of pks replaces the links", async () => {
    const { pid, childId } = await createWithRelations();
    const extraId = uid("ch");
    await childRepo().create(new NullRelChild({ id: extraId, name: "extra" }));

    await repo.update(parent(pid, { children: [extraId] }));
    const read = await repo.read(pid);
    expect((read.children ?? []).length).toBe(1);
    expect(`${(read.children ?? [])[0].id}`).toBe(extraId);
    // cascade: the displaced child row is deleted.
    await expect(childRepo().read(childId)).rejects.toBeDefined();
  });
});
