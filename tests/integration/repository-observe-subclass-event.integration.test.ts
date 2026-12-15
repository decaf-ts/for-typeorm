import { column, Observer, pk, table } from "@decaf-ts/core";
import { uses } from "@decaf-ts/decoration";
import { model, Model, ModelArg } from "@decaf-ts/decorator-validation";
import {
  ConflictError,
  NotFoundError,
  OperationKeys,
} from "@decaf-ts/db-decorators";
import { DataSource, DataSourceOptions } from "typeorm";
import { TypeORMAdapter } from "../../src/TypeORMAdapter";
import { TypeORMFlavour } from "../../src/constants";
import { TypeORMRepository } from "../../src/TypeORMRepository";

/**
 * Regression reproduction for the PTP frontend bug.
 *
 * PTP declares the shared `Token` model and the UI-only `TokenModel` subclass
 * on the same table (`token`) and only creates the `TokenModel` repository.
 * The backend then emits an event whose table is the base model name `"Token"`.
 *
 * The repository filter must accept that event even though the event string
 * (`"Token"`) and the table name (`"token"`) are not identical.
 */
@uses(TypeORMFlavour)
@table("token")
@model()
class Token extends Model {
  @pk({ type: Number })
  id!: number;

  @column("name")
  name!: string;

  constructor(arg?: ModelArg<Token>) {
    super(arg);
  }
}

@table("token")
@model()
class TokenModel extends Token {
  constructor(arg?: ModelArg<TokenModel>) {
    super(arg);
  }
}

const admin = "alfred";
const admin_password = "password";
const user = "observer_subclass_user";
const user_password = "password";
const dbName = "observer_subclass_db";
const dbHost = process.env.TYPEORM_HOST || "localhost";
const dbPort = Number(process.env.POSTGRES_PORT ?? 5432);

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
  username: user,
  password: user_password,
  database: dbName,
  host: dbHost,
  port: dbPort,
  synchronize: true,
  logging: false,
};

jest.setTimeout(120000);

const flush = (ms = 100) => new Promise((resolve) => setTimeout(resolve, ms));

let con: DataSource;
let adapter: TypeORMAdapter;

describe("TypeORM observer event matching (live db)", () => {
  let baseRepo: TypeORMRepository<Token>;
  let uiRepo: TypeORMRepository<TokenModel>;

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
    baseRepo = new TypeORMRepository(adapter, Token, true);
    uiRepo = new TypeORMRepository(adapter, TokenModel, true);
  });

  afterAll(async () => {
    if (con) await con.destroy();
    await adapter?.shutdown();
    con = await TypeORMAdapter.connect(config);
    await TypeORMAdapter.deleteDatabase(con, dbName, user);
    await TypeORMAdapter.deleteUser(con, user, admin);
    await con.destroy();
  });

  it("notifies the subclass observer when a token is created through the repository", async () => {
    const baseMock = jest.fn();
    const uiMock = jest.fn();
    const baseObserver: Observer = { refresh: baseMock };
    const uiObserver: Observer = { refresh: uiMock };

    baseRepo.observe(baseObserver);
    uiRepo.observe(uiObserver);
    await flush();

    // Create through the base model repository; the UI subclass repository is
    // the observer, exactly like the frontend list.
    const created = await baseRepo.create(new Token({ name: "ptp-repro" }));
    expect(created).toBeDefined();
    await flush(500);

    expect(baseMock).toHaveBeenCalled();
    expect(baseMock.mock.calls[0][1]).toBe(OperationKeys.CREATE);
    expect(uiMock).toHaveBeenCalled();
    expect(uiMock.mock.calls[0][1]).toBe(OperationKeys.CREATE);

    baseRepo.unObserve(baseObserver);
    uiRepo.unObserve(uiObserver);
  });

  it("notifies the observer when a remote event identifies the model by name", async () => {
    const uiMock = jest.fn();
    const uiObserver: Observer = { refresh: uiMock };
    uiRepo.observe(uiObserver);

    const ctx = await adapter.context(OperationKeys.CREATE, {}, Token);
    await adapter.updateObservers(Token.name, OperationKeys.CREATE, 1, ctx);
    await flush();

    expect(uiMock).toHaveBeenCalled();
    expect(uiMock.mock.calls[0][1]).toBe(OperationKeys.CREATE);
    uiRepo.unObserve(uiObserver);
  });

  it("matches event filters by table name and by model name", async () => {
    const ctx = await adapter.context(OperationKeys.CREATE, {}, Token);
    const filter = uiRepo.filters.onlyOnCreate;

    expect(filter("token", OperationKeys.CREATE, 1, ctx)).toBe(true);
    expect(filter(Token.name, OperationKeys.CREATE, 1, ctx)).toBe(true);
    expect(filter(Token, OperationKeys.CREATE, 1, ctx)).toBe(true);
    expect(filter("unrelated", OperationKeys.CREATE, 1, ctx)).toBe(false);
    expect(filter(Token.name, OperationKeys.UPDATE, 1, ctx)).toBe(false);
  });
});
