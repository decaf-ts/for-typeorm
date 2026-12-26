import { it } from "@decaf-ts/for-testing";
import mysql from "mysql2/promise";
import { Client } from "pg";
import { DataSourceOptions } from "typeorm";

import {
  Adapter,
  Cascade,
  column,
  manyToMany,
  manyToOne,
  Observer,
  oneToMany,
  oneToOne,
  pk,
  Repository,
  table,
  tableName,
} from "@decaf-ts/core";
import { Constructor, Metadata, uses } from "@decaf-ts/decoration";
import { Model, model, ModelArg, required } from "@decaf-ts/decorator-validation";
import {
  NotFoundError,
  OperationKeys,
} from "@decaf-ts/db-decorators";

import { TypeORMAdapter } from "../../src/TypeORMAdapter";
import { TypeORMFlavour } from "../../src/constants";

/**
 * Empirical cascade matrix for SAA-4882 / SAA-4883.
 *
 * TypeORMAdapter.delete/deleteAll now use entity-aware TypeORM `repo.remove()`
 * on shallow copies. This suite records, on live PostgreSQL 16 and MySQL 8.4:
 * - the physical FK rules (ON DELETE / ON UPDATE) each relation creates;
 * - which related rows TypeORM remove() / Decaf delete hooks actually remove
 *   for single delete and bulk deleteAll;
 * - eager (`populate: true`) vs non-eager (`populate: false`) behaviour;
 * - Cascade.CASCADE vs Cascade.NONE;
 * - whether Decaf onDelete hooks (oneToOne/oneToMany) and TypeORM remove()
 *   cascade overlap (duplicate delete work/events).
 */

class CmEntity extends Model {
  @pk({ type: "String", generated: false })
  id!: string;

  @column("name")
  @required()
  name!: string;

  constructor(arg?: ModelArg<CmEntity>) {
    super(arg);
  }
}

/* ----------------------------- oneToOne ----------------------------- */

@uses(TypeORMFlavour)
@table("tst_cm_o2o_target")
@model()
class CmO2OTarget extends CmEntity {}

@uses(TypeORMFlavour)
@table("tst_cm_o2o_c_e")
@model()
class CmO2OCascadeEager extends CmEntity {
  @oneToOne(
    () => CmO2OTarget,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  target?: CmO2OTarget | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_o2o_c_l")
@model()
class CmO2OCascadeLazy extends CmEntity {
  @oneToOne(
    () => CmO2OTarget,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  target?: CmO2OTarget | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_o2o_n_e")
@model()
class CmO2ONoneEager extends CmEntity {
  @oneToOne(
    () => CmO2OTarget,
    { update: Cascade.NONE, delete: Cascade.NONE },
    true
  )
  target?: CmO2OTarget | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_o2o_n_l")
@model()
class CmO2ONoneLazy extends CmEntity {
  @oneToOne(
    () => CmO2OTarget,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  target?: CmO2OTarget | string;
}

/* ----------------------------- manyToOne ----------------------------- */

@uses(TypeORMFlavour)
@table("tst_cm_m2o_target")
@model()
class CmM2OTarget extends CmEntity {}

@uses(TypeORMFlavour)
@table("tst_cm_m2o_c_e")
@model()
class CmM2OCascadeEager extends CmEntity {
  @manyToOne(
    () => CmM2OTarget,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  target?: CmM2OTarget | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_m2o_c_l")
@model()
class CmM2OCascadeLazy extends CmEntity {
  @manyToOne(
    () => CmM2OTarget,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  target?: CmM2OTarget | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_m2o_n_e")
@model()
class CmM2ONoneEager extends CmEntity {
  @manyToOne(
    () => CmM2OTarget,
    { update: Cascade.NONE, delete: Cascade.NONE },
    true
  )
  target?: CmM2OTarget | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_m2o_n_l")
@model()
class CmM2ONoneLazy extends CmEntity {
  @manyToOne(
    () => CmM2OTarget,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  target?: CmM2OTarget | string;
}

/* ----------------------------- oneToMany ----------------------------- */

@uses(TypeORMFlavour)
@table("tst_cm_o2m_ce_child")
@model()
class CmO2MCECascadeChild extends CmEntity {
  @manyToOne(
    () => CmO2MCascadeEagerParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: CmO2MCascadeEagerParent | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_o2m_ce_parent")
@model()
class CmO2MCascadeEagerParent extends CmEntity {
  @oneToMany(
    () => CmO2MCECascadeChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  children?: (CmO2MCECascadeChild | string)[];
}

@uses(TypeORMFlavour)
@table("tst_cm_o2m_cl_child")
@model()
class CmO2MCLCascadeChild extends CmEntity {
  @manyToOne(
    () => CmO2MCascadeLazyParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: CmO2MCascadeLazyParent | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_o2m_cl_parent")
@model()
class CmO2MCascadeLazyParent extends CmEntity {
  @oneToMany(
    () => CmO2MCLCascadeChild,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  children?: (CmO2MCLCascadeChild | string)[];
}

@uses(TypeORMFlavour)
@table("tst_cm_o2m_ne_child")
@model()
class CmO2MNENoneChild extends CmEntity {
  @manyToOne(
    () => CmO2MNoneEagerParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: CmO2MNoneEagerParent | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_o2m_ne_parent")
@model()
class CmO2MNoneEagerParent extends CmEntity {
  @oneToMany(
    () => CmO2MNENoneChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    true
  )
  children?: (CmO2MNENoneChild | string)[];
}

@uses(TypeORMFlavour)
@table("tst_cm_o2m_nl_child")
@model()
class CmO2MNLNoneChild extends CmEntity {
  @manyToOne(
    () => CmO2MNoneLazyParent,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  parent?: CmO2MNoneLazyParent | string;
}

@uses(TypeORMFlavour)
@table("tst_cm_o2m_nl_parent")
@model()
class CmO2MNoneLazyParent extends CmEntity {
  @oneToMany(
    () => CmO2MNLNoneChild,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  children?: (CmO2MNLNoneChild | string)[];
}

/* ----------------------------- manyToMany ----------------------------- */

@uses(TypeORMFlavour)
@table("tst_cm_m2m_tag")
@model()
class CmM2MTag extends CmEntity {}

@uses(TypeORMFlavour)
@table("tst_cm_m2m_c_e")
@model()
class CmM2MCascadeEager extends CmEntity {
  @manyToMany(
    () => CmM2MTag,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    true
  )
  tags?: (CmM2MTag | string)[];
}

@uses(TypeORMFlavour)
@table("tst_cm_m2m_c_l")
@model()
class CmM2MCascadeLazy extends CmEntity {
  @manyToMany(
    () => CmM2MTag,
    { update: Cascade.CASCADE, delete: Cascade.CASCADE },
    false
  )
  tags?: (CmM2MTag | string)[];
}

@uses(TypeORMFlavour)
@table("tst_cm_m2m_n_e")
@model()
class CmM2MNoneEager extends CmEntity {
  @manyToMany(
    () => CmM2MTag,
    { update: Cascade.NONE, delete: Cascade.NONE },
    true
  )
  tags?: (CmM2MTag | string)[];
}

@uses(TypeORMFlavour)
@table("tst_cm_m2m_n_l")
@model()
class CmM2MNoneLazy extends CmEntity {
  @manyToMany(
    () => CmM2MTag,
    { update: Cascade.NONE, delete: Cascade.NONE },
    false
  )
  tags?: (CmM2MTag | string)[];
}


type RelationKind = "oneToOne" | "manyToOne" | "oneToMany" | "manyToMany";
type CascadeKind = "CASCADE" | "NONE";

interface ScenarioSpec {
  key: string;
  relation: RelationKind;
  cascade: CascadeKind;
  populate: boolean;
  owner: Constructor<any>;
  related: Constructor<any>;
  relationProp: string;
}

const SPECS: ScenarioSpec[] = [
  {
    key: "oneToOne CASCADE eager",
    relation: "oneToOne",
    cascade: "CASCADE",
    populate: true,
    owner: CmO2OCascadeEager,
    related: CmO2OTarget,
    relationProp: "target",
  },
  {
    key: "oneToOne CASCADE lazy",
    relation: "oneToOne",
    cascade: "CASCADE",
    populate: false,
    owner: CmO2OCascadeLazy,
    related: CmO2OTarget,
    relationProp: "target",
  },
  {
    key: "oneToOne NONE eager",
    relation: "oneToOne",
    cascade: "NONE",
    populate: true,
    owner: CmO2ONoneEager,
    related: CmO2OTarget,
    relationProp: "target",
  },
  {
    key: "oneToOne NONE lazy",
    relation: "oneToOne",
    cascade: "NONE",
    populate: false,
    owner: CmO2ONoneLazy,
    related: CmO2OTarget,
    relationProp: "target",
  },
  {
    key: "manyToOne CASCADE eager",
    relation: "manyToOne",
    cascade: "CASCADE",
    populate: true,
    owner: CmM2OCascadeEager,
    related: CmM2OTarget,
    relationProp: "target",
  },
  {
    key: "manyToOne CASCADE lazy",
    relation: "manyToOne",
    cascade: "CASCADE",
    populate: false,
    owner: CmM2OCascadeLazy,
    related: CmM2OTarget,
    relationProp: "target",
  },
  {
    key: "manyToOne NONE eager",
    relation: "manyToOne",
    cascade: "NONE",
    populate: true,
    owner: CmM2ONoneEager,
    related: CmM2OTarget,
    relationProp: "target",
  },
  {
    key: "manyToOne NONE lazy",
    relation: "manyToOne",
    cascade: "NONE",
    populate: false,
    owner: CmM2ONoneLazy,
    related: CmM2OTarget,
    relationProp: "target",
  },
  {
    key: "oneToMany CASCADE eager",
    relation: "oneToMany",
    cascade: "CASCADE",
    populate: true,
    owner: CmO2MCascadeEagerParent,
    related: CmO2MCECascadeChild,
    relationProp: "children",
  },
  {
    key: "oneToMany CASCADE lazy",
    relation: "oneToMany",
    cascade: "CASCADE",
    populate: false,
    owner: CmO2MCascadeLazyParent,
    related: CmO2MCLCascadeChild,
    relationProp: "children",
  },
  {
    key: "oneToMany NONE eager",
    relation: "oneToMany",
    cascade: "NONE",
    populate: true,
    owner: CmO2MNoneEagerParent,
    related: CmO2MNENoneChild,
    relationProp: "children",
  },
  {
    key: "oneToMany NONE lazy",
    relation: "oneToMany",
    cascade: "NONE",
    populate: false,
    owner: CmO2MNoneLazyParent,
    related: CmO2MNLNoneChild,
    relationProp: "children",
  },
  {
    key: "manyToMany CASCADE eager",
    relation: "manyToMany",
    cascade: "CASCADE",
    populate: true,
    owner: CmM2MCascadeEager,
    related: CmM2MTag,
    relationProp: "tags",
  },
  {
    key: "manyToMany CASCADE lazy",
    relation: "manyToMany",
    cascade: "CASCADE",
    populate: false,
    owner: CmM2MCascadeLazy,
    related: CmM2MTag,
    relationProp: "tags",
  },
  {
    key: "manyToMany NONE eager",
    relation: "manyToMany",
    cascade: "NONE",
    populate: true,
    owner: CmM2MNoneEager,
    related: CmM2MTag,
    relationProp: "tags",
  },
  {
    key: "manyToMany NONE lazy",
    relation: "manyToMany",
    cascade: "NONE",
    populate: false,
    owner: CmM2MNoneLazy,
    related: CmM2MTag,
    relationProp: "tags",
  },
];

const admin = "alfred";
const adminPassword = "password";
const pgDbName = "cm_pg_db";
const pgUser = "cm_pg_user";
const pgUserPassword = "password";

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

const flush = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

interface FkRule {
  constraint: string;
  table: string;
  referencedTable: string;
  onDelete: string;
  onUpdate: string;
}

interface DialectHarness {
  name: "postgres" | "mysql";
  adapter: TypeORMAdapter;
  fkRules: (table: string) => Promise<FkRule[]>;
  row: (table: string, id: string) => Promise<any | undefined>;
  countJunction: (
    table: string,
    column: string,
    value: string
  ) => Promise<number>;
  cleanup: () => Promise<void>;
}

const pgFkMap: Record<string, string> = {
  n: "SET NULL",
  c: "CASCADE",
  a: "NO ACTION",
  r: "RESTRICT",
  d: "SET DEFAULT",
};

const describeError = (e: unknown) => {
  const err = e as any;
  if (!err) return undefined;
  const code = err.code ?? err.driverError?.code;
  return `${err.name ?? "Error"}: ${err.message ?? `${e}`}${code ? ` [${code}]` : ""}`;
};

describe("TypeORM remove() cascade matrix (Postgres + MySQL)", () => {
  const runDialectSuite = (
    dialect: "postgres" | "mysql",
    createHarness: () => Promise<DialectHarness>
  ) => {
    describe(`${dialect}`, () => {
      let harness: DialectHarness;
      let adapter: TypeORMAdapter;
      let observer: Observer & { refresh: jest.Mock };
      let seq = 0;
      let deleteEvents: { table: string; id: string }[] = [];
      let adapterCalls: string[] = [];

      const repoFor = <M extends Model>(model: Constructor<M>) =>
        Repository.forModel(model, adapter.alias) as Repository<M, TypeORMAdapter>;

      const tableNameOf = (modelOrConstructor: any): string => {
        if (typeof modelOrConstructor === "string") return modelOrConstructor;
        try {
          return tableName(modelOrConstructor);
        } catch {
          return modelOrConstructor?.name ?? `${modelOrConstructor}`;
        }
      };

      beforeAll(async () => {
        harness = await createHarness();
        adapter = harness.adapter;

        deleteEvents = [];
        observer = {
          refresh: jest.fn((model, operation, id) => {
            if (operation === OperationKeys.DELETE)
              deleteEvents.push({
                table: tableNameOf(model),
                id: `${id}`,
              });
            return Promise.resolve();
          }),
        } as any;
        // The observer is attached only around delete operations: TypeORM's
        // join-table insert emits an InsertEvent without an entity, which the
        // existing afterInsert subscriber does not guard against.
        await flush(100);
      }, 600000);

      afterAll(async () => {
        await flush(100);
        if (harness) await harness.cleanup();
      }, 600000);

      beforeEach(() => {
        deleteEvents = [];
        observer.refresh.mockClear();
      });

      const junctionMeta = (owner: Constructor<any>, prop: string) => {
        const meta = adapter.client.getMetadata(Metadata.constr(owner));
        const rel = meta.relations.find((r) => r.propertyName === prop);
        if (!rel || !rel.junctionEntityMetadata)
          throw new Error(
            `No junction metadata for ${owner.name}.${prop}`
          );
        return rel.junctionEntityMetadata;
      };

      const isPresent = async (model: Constructor<any>, id: string) => {
        try {
          await repoFor(model).read(id);
          return true;
        } catch (e: unknown) {
          if (e instanceof NotFoundError) return false;
          return `error:${describeError(e)}`;
        }
      };

      const runOperation = async (
        spec: ScenarioSpec,
        operation: "single" | "bulk"
      ) => {
        const runId = `${dialect}-${++seq}`;
        const ownerRepo = repoFor(spec.owner);
        const relatedRepo = repoFor(spec.related);
        const ownerIds =
          operation === "single" ? [`${runId}-o0`] : [`${runId}-o0`, `${runId}-o1`];
        const relatedPerOwner: Record<string, string[]> = {};
        let junctionTable: string | undefined;
        let junctionOwnerColumn: string | undefined;

        if (spec.relation === "oneToOne" || spec.relation === "manyToOne") {
          for (const ownerId of ownerIds) {
            const relatedId = `${runId}-t-${ownerId.slice(-2)}`;
            relatedPerOwner[ownerId] = [relatedId];
            await relatedRepo.create(
              new spec.related({ id: relatedId, name: `target-${relatedId}` } as any)
            );
            await ownerRepo.create(
              new spec.owner({
                id: ownerId,
                name: `owner-${ownerId}`,
                [spec.relationProp]: relatedId,
              } as any)
            );
          }
        } else if (spec.relation === "oneToMany") {
          for (const ownerId of ownerIds) {
            await ownerRepo.create(
              new spec.owner({ id: ownerId, name: `parent-${ownerId}` } as any)
            );
            const childIds = [`${runId}-c0-${ownerId.slice(-2)}`, `${runId}-c1-${ownerId.slice(-2)}`];
            relatedPerOwner[ownerId] = childIds;
            for (const childId of childIds) {
              await relatedRepo.create(
                new spec.related({
                  id: childId,
                  name: `child-${childId}`,
                  parent: ownerId,
                } as any)
              );
            }
          }
        } else {
          for (const ownerId of ownerIds) {
            const tagIds = [
              `${runId}-tag0-${ownerId.slice(-2)}`,
              `${runId}-tag1-${ownerId.slice(-2)}`,
            ];
            relatedPerOwner[ownerId] = tagIds;
            const tags = [];
            for (const tagId of tagIds) {
              tags.push(
                await relatedRepo.create(
                  new spec.related({ id: tagId, name: `tag-${tagId}` } as any)
                )
              );
            }
            await ownerRepo.create(
              new spec.owner({
                id: ownerId,
                name: `owner-${ownerId}`,
                [spec.relationProp]: tags,
              } as any)
            );
          }
          const jm = junctionMeta(spec.owner, spec.relationProp);
          junctionTable = jm.tableName;
          const ownerTable = tableNameOf(spec.owner);
          const ownerFk = jm.foreignKeys.find(
            (fk) => fk.referencedEntityMetadata.tableName === ownerTable
          );
          if (!ownerFk)
            throw new Error(
              `No owner FK on junction ${junctionTable} referencing ${ownerTable}`
            );
          junctionOwnerColumn = ownerFk.columns[0].databaseName;
        }

        deleteEvents = [];
        observer.refresh.mockClear();
        adapterCalls = [];

        let error: string | undefined;
        const unobserveForDelete = adapter.observe(observer);
        await flush(50);
        try {
          if (operation === "single") await ownerRepo.delete(ownerIds[0]);
          else await ownerRepo.deleteAll(ownerIds);
        } catch (e: unknown) {
          error = describeError(e);
        } finally {
          await flush(250);
          unobserveForDelete();
          await flush(50);
        }

        const ownerRows: Record<string, boolean | string> = {};
        for (const id of ownerIds) ownerRows[id] = await isPresent(spec.owner, id);

        const relatedRows: Record<string, boolean | string> = {};
        const childFks: Record<string, any> = {};
        for (const id of ownerIds) {
          for (const rid of relatedPerOwner[id]) {
            relatedRows[rid] = await isPresent(spec.related, rid);
            if (
              spec.relation === "oneToMany" &&
              typeof relatedRows[rid] === "boolean" &&
              relatedRows[rid] === true
            ) {
              const row = await harness.row(tableNameOf(spec.related), rid);
              childFks[rid] = {
                parentId: row?.parentId ?? row?.parent ?? null,
              };
            }
          }
        }

        let junctionRows: number | undefined;
        if (spec.relation === "manyToMany") {
          junctionRows = 0;
          for (const ownerId of ownerIds) {
            junctionRows += await harness.countJunction(
              junctionTable!,
              junctionOwnerColumn!,
              ownerId
            );
          }
        }

        const eventCounts: Record<string, number> = {};
        for (const evt of deleteEvents) {
          const key = `${evt.table}:${evt.id}`;
          eventCounts[key] = (eventCounts[key] ?? 0) + 1;
        }

        const adapterCallCounts: Record<string, number> = {};
        for (const call of adapterCalls) {
          adapterCallCounts[call] = (adapterCallCounts[call] ?? 0) + 1;
        }

        return {
          ownerDeleted: ownerIds.map((id) => ownerRows[id] === false),
          ownerRows,
          relatedRows,
          childFks,
          junctionRows,
          error,
          deleteEvents: eventCounts,
          adapterCalls: adapterCallCounts,
        };
      };

      const fkForSpec = async (spec: ScenarioSpec) => {
        if (spec.relation === "oneToOne" || spec.relation === "manyToOne") {
          return harness.fkRules(tableNameOf(spec.owner));
        }
        if (spec.relation === "oneToMany") {
          return harness.fkRules(tableNameOf(spec.related));
        }
        const jm = junctionMeta(spec.owner, spec.relationProp);
        return harness.fkRules(jm.tableName);
      };

      const assertFkRules = (spec: ScenarioSpec, fkRules: FkRule[]) => {
        const ownerTable = tableNameOf(spec.owner);
        const relatedTable = tableNameOf(spec.related);
        const upd =
          spec.cascade === "CASCADE" ? "CASCADE" : "NO ACTION";
        if (
          spec.relation === "oneToOne" ||
          spec.relation === "manyToOne"
        ) {
          expect(fkRules).toHaveLength(1);
          expect(fkRules[0]).toMatchObject({
            table: ownerTable,
            referencedTable: relatedTable,
            onDelete: spec.cascade === "CASCADE" ? "SET NULL" : "NO ACTION",
            onUpdate: upd,
          });
          return;
        }
        if (spec.relation === "oneToMany") {
          expect(fkRules).toHaveLength(1);
          expect(fkRules[0]).toMatchObject({
            table: relatedTable,
            referencedTable: ownerTable,
            onDelete: spec.cascade === "CASCADE" ? "SET NULL" : "NO ACTION",
            onUpdate: upd,
          });
          return;
        }
        expect(fkRules).toHaveLength(2);
        const tagFk = fkRules.find(
          (fk) => fk.referencedTable === relatedTable
        );
        const ownerFk = fkRules.find(
          (fk) => fk.referencedTable === ownerTable
        );
        expect(tagFk).toBeDefined();
        expect(ownerFk).toBeDefined();
        // TypeORM always emits CASCADE/CASCADE on the junction FK to the
        // referenced (tag) table, even when the relation declares NONE.
        expect(tagFk).toMatchObject({
          onDelete: "CASCADE",
          onUpdate: "CASCADE",
        });
        expect(ownerFk).toMatchObject({
          onDelete: spec.cascade === "CASCADE" ? "CASCADE" : "NO ACTION",
          onUpdate: upd,
        });
      };

      const assertOutcome = (
        spec: ScenarioSpec,
        operation: "single" | "bulk",
        outcome: any
      ) => {
        const ownerIds = Object.keys(outcome.ownerRows);
        const relatedIds = Object.keys(outcome.relatedRows);
        const ownerTable = tableNameOf(spec.owner);
        const relatedTable = tableNameOf(spec.related);
        const isBulk = operation === "bulk";

        const eventTableTotals: Record<string, number> = {};
        for (const [key, count] of Object.entries(outcome.deleteEvents)) {
          expect(count).toBe(1);
          const table = key.slice(0, key.lastIndexOf(":"));
          eventTableTotals[table] =
            (eventTableTotals[table] ?? 0) + (count as number);
        }
        for (const count of Object.values(outcome.adapterCalls))
          expect(count).toBe(1);

        const adapterCallsFor = (table: string) =>
          Object.keys(outcome.adapterCalls).filter(
            (key) =>
              key.startsWith(`delete:${table}:`) ||
              key.startsWith(`deleteAll:${table}:`)
          );
        expect(adapterCallsFor(ownerTable)).toHaveLength(1);

        if (spec.relation === "oneToMany" && spec.cascade === "NONE") {
          expect(outcome.error).toMatch(/foreign key constraint/i);
          expect(outcome.ownerDeleted.every((v: boolean) => v === false)).toBe(
            true
          );
          for (const id of relatedIds) {
            expect(outcome.relatedRows[id]).toBe(true);
            expect(outcome.childFks[id].parentId).toBeTruthy();
            expect(ownerIds).toContain(outcome.childFks[id].parentId);
          }
          expect(eventTableTotals[ownerTable] ?? 0).toBe(0);
          expect(eventTableTotals[relatedTable] ?? 0).toBe(0);
          expect(adapterCallsFor(relatedTable)).toHaveLength(0);
          return;
        }

        expect(outcome.error).toBeUndefined();
        expect(outcome.ownerDeleted.every((v: boolean) => v === true)).toBe(
          true
        );

        let expectedRelatedEvents = 0;
        let expectedRelatedAdapterCalls = 0;
        if (spec.relation === "manyToOne") {
          if (spec.cascade === "CASCADE" && spec.populate)
            expectedRelatedEvents = relatedIds.length;
        } else if (spec.cascade === "CASCADE") {
          if (spec.populate) {
            expectedRelatedEvents = relatedIds.length;
            expectedRelatedAdapterCalls = ownerIds.length;
          } else if (!isBulk) {
            expectedRelatedEvents = relatedIds.length;
            expectedRelatedAdapterCalls = 1;
          }
        }

        expect(eventTableTotals[ownerTable] ?? 0).toBe(ownerIds.length);
        expect(eventTableTotals[relatedTable] ?? 0).toBe(
          expectedRelatedEvents
        );
        expect(adapterCallsFor(relatedTable)).toHaveLength(
          expectedRelatedAdapterCalls
        );

        for (const id of relatedIds) {
          expect(outcome.relatedRows[id]).toBe(
            expectedRelatedEvents === 0
          );
        }

        if (
          spec.relation === "oneToMany" &&
          spec.cascade === "CASCADE" &&
          !spec.populate &&
          isBulk
        ) {
          for (const id of relatedIds)
            expect(outcome.childFks[id].parentId).toBeNull();
        }

        if (spec.relation === "manyToMany")
          expect(outcome.junctionRows).toBe(0);
      };

      for (const spec of SPECS) {
        it(spec.key, async () => {
          const fkRules = await fkForSpec(spec);
          assertFkRules(spec, fkRules);

          const runWithSpies = async (operation: "single" | "bulk") => {
            const origDelete = TypeORMAdapter.prototype.delete;
            const origDeleteAll = TypeORMAdapter.prototype.deleteAll;
            const d = jest
              .spyOn(TypeORMAdapter.prototype, "delete")
              .mockImplementation(function (this: TypeORMAdapter, m: any, id: any, ...args: any[]) {
                adapterCalls.push(
                  `delete:${tableNameOf(m)}:${JSON.stringify(id)}`
                );
                return origDelete.apply(this, [m, id, ...args] as any);
              } as any);
            const da = jest
              .spyOn(TypeORMAdapter.prototype, "deleteAll")
              .mockImplementation(function (this: TypeORMAdapter, m: any, ids: any[], ...args: any[]) {
                adapterCalls.push(
                  `deleteAll:${tableNameOf(m)}:${JSON.stringify(ids)}`
                );
                return origDeleteAll.apply(this, [m, ids, ...args] as any);
              } as any);
            try {
              return await runOperation(spec, operation);
            } finally {
              d.mockRestore();
              da.mockRestore();
            }
          };

          const single = await runWithSpies("single");
          const bulk = await runWithSpies("bulk");

          const summarize = (outcome: any) => ({
            ownerDeleted: outcome.ownerDeleted,
            relatedDeleted: Object.values(outcome.relatedRows).filter(
              (v) => v === false
            ).length,
            relatedRetained: Object.values(outcome.relatedRows).filter(
              (v) => v === true
            ).length,
            childFks: outcome.childFks,
            junctionRows: outcome.junctionRows,
            error: outcome.error,
            deleteEvents: outcome.deleteEvents,
            adapterCalls: outcome.adapterCalls,
          });
          console.log(
            `[SAA-4883][matrix] ${JSON.stringify({
              dialect,
              key: spec.key,
              fkRules: fkRules.map(
                (fk) =>
                  `${fk.referencedTable}:${fk.onDelete}/${fk.onUpdate}`
              ),
              single: summarize(single),
              bulk: summarize(bulk),
            })}`
          );

          assertOutcome(spec, "single", single);
          assertOutcome(spec, "bulk", bulk);
        });
      }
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
          // adapter may not have initialised
        }
        if (adapter) Adapter.unregister(adapter.alias);
        (Repository as any)._cache = {};
        const con = await TypeORMAdapter.connect(pgAdminConfig);
        await TypeORMAdapter.deleteDatabase(con, pgDbName, pgUser);
        await TypeORMAdapter.deleteUser(con, pgUser, admin);
        await con.destroy();
      },
      fkRules: async (tableName: string) => {
        const { rows } = await client.query(
          `SELECT c.conname AS constraint_name,
                  cl.relname AS table_name,
                  pcl.relname AS referenced_table,
                  c.confdeltype AS on_delete,
                  c.confupdtype AS on_update
             FROM pg_constraint c
             JOIN pg_class cl ON cl.oid = c.conrelid
             JOIN pg_namespace n ON n.oid = cl.relnamespace
             JOIN pg_class pcl ON pcl.oid = c.confrelid
            WHERE c.contype = 'f' AND cl.relname = $1 AND n.nspname = 'public'
            ORDER BY c.conname`,
          [tableName]
        );
        return rows.map((r: any) => ({
          constraint: r.constraint_name,
          table: r.table_name,
          referencedTable: r.referenced_table,
          onDelete: pgFkMap[r.on_delete] ?? r.on_delete,
          onUpdate: pgFkMap[r.on_update] ?? r.on_update,
        }));
      },
      row: async (tableName: string, id: string) => {
        const { rows } = await client.query(
          `SELECT * FROM "${tableName}" WHERE "id" = $1`,
          [id]
        );
        return rows[0];
      },
      countJunction: async (table, column, value) => {
        const { rows } = await client.query(
          `SELECT COUNT(*)::int AS c FROM "${table}" WHERE "${column}" = $1`,
          [value]
        );
        return rows[0].c;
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

    const dropOurTables = async () => {
      const [rows] = await con.query(
        "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'tst_cm_%'"
      );
      await con.query("SET FOREIGN_KEY_CHECKS = 0");
      for (const row of rows as any[]) {
        await con.query(`DROP TABLE IF EXISTS \`${row.name}\``);
      }
      await con.query("SET FOREIGN_KEY_CHECKS = 1");
    };

    await dropOurTables();

    const adapter = new TypeORMAdapter(mysqlConfig);
    await adapter.initialize();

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
          await dropOurTables();
        } finally {
          await con.end().catch(() => undefined);
        }
      },
      fkRules: async (tableName: string) => {
        const [rows] = await con.query(
          "SELECT CONSTRAINT_NAME AS constraint_name, TABLE_NAME AS table_name, " +
            "REFERENCED_TABLE_NAME AS referenced_table, DELETE_RULE AS on_delete, " +
            "UPDATE_RULE AS on_update FROM information_schema.REFERENTIAL_CONSTRAINTS " +
            "WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY CONSTRAINT_NAME",
          [tableName]
        );
        return (rows as any[]).map((r) => ({
          constraint: r.constraint_name,
          table: r.table_name,
          referencedTable: r.referenced_table,
          onDelete: r.on_delete,
          onUpdate: r.on_update,
        }));
      },
      row: async (tableName: string, id: string) => {
        const [rows] = await con.query(
          `SELECT * FROM \`${tableName}\` WHERE \`id\` = ?`,
          [id]
        );
        return (rows as any[])[0];
      },
      countJunction: async (table, column, value) => {
        const [rows] = await con.query(
          `SELECT COUNT(*) AS c FROM \`${table}\` WHERE \`${column}\` = ?`,
          [value]
        );
        return Number((rows as any[])[0].c);
      },
    };
  });
});
