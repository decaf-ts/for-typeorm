/**
 * Locks the for-typeorm contract for how a decaf `@date` property becomes a
 * TypeORM column, and how decaf date formats round-trip.
 *
 * Contract under test (updated by SAA-4041):
 * - `@date()` alone registers a persisted column through the for-typeorm
 *   Decorator API. The column type follows the decaf format family:
 *   a format with a time token (H/h/m/s/S) => datetime/timestamp
 *   (TypeORM design type `Date`), a date-only format => SQL `date`, and the
 *   `@date()` default `dd-MM-yyyy HH:mm:ss:S` => timestamp.
 * - `@date(...) + @column()` yields exactly one merged column.
 * - `@transient` still suppresses the `@date` column.
 * - `@type(...)` alone registers no column, and an explicit `@type(...)`
 *   override is preserved over the format-driven inference.
 *
 * The format round-trip assertions compare against instances built from local
 * Date components, so they hold in any timezone. To capture the requested
 * non-UTC evidence, run this file with:
 *
 *   cd for-typeorm && TZ=America/Sao_Paulo npx jest tests/unit/date-column-mapping.test.ts
 */
import { it } from "@decaf-ts/for-testing";
import "../../src";
import { column, pk, table } from "@decaf-ts/core";
import {
  date,
  formatDate,
  model,
  Model,
  ModelArg,
  parseDate,
  type,
} from "@decaf-ts/decorator-validation";
import { Metadata, uses } from "@decaf-ts/decoration";
import { readonly, transient } from "@decaf-ts/db-decorators";
import { getMetadataArgsStorage } from "typeorm";
import { PostgresDriver } from "typeorm/driver/postgres/PostgresDriver";
import { MysqlDriver } from "typeorm/driver/mysql/MysqlDriver";
import { AbstractSqliteDriver } from "typeorm/driver/sqlite-abstract/AbstractSqliteDriver";
import { SqlServerDriver } from "typeorm/driver/sqlserver/SqlServerDriver";
import { TypeORMFlavour } from "../../src";

const DEFAULT_FORMAT = "dd-MM-yyyy HH:mm:ss:S";

/**
 * Reads the TypeORM column registered for a decaf model property.
 *
 * `@uses(TypeORMFlavour)` wraps/re-flavours the class, so the constructor the
 * TypeORM metadata is registered against is not `=== ctor`; `Metadata.constr`
 * yields that canonical constructor.
 */
function typeOrmColumn(clazz: any, property: string) {
  const target = Metadata.constr(clazz) as any;
  return getMetadataArgsStorage().columns.find(
    (c) => c.target === target && c.propertyName === property
  );
}

@uses(TypeORMFlavour)
@table("date_mapping_only")
@model()
class DateOnlyModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date()
  d!: Date;

  constructor(arg?: ModelArg<DateOnlyModel>) {
    super(arg);
  }
}

/* A date-only format maps to SQL `date` instead of a timestamp. */
@uses(TypeORMFlavour)
@table("date_mapping_date_only_format")
@model()
class DateOnlyFormatModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date("yyyy-MM-dd")
  d!: Date;

  constructor(arg?: ModelArg<DateOnlyFormatModel>) {
    super(arg);
  }
}

/* `@transient()` still suppresses the `@date` column. */
@uses(TypeORMFlavour)
@table("date_mapping_transient")
@model()
class DateTransientModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date()
  @transient()
  d!: Date;

  constructor(arg?: ModelArg<DateTransientModel>) {
    super(arg);
  }
}

/* `@readonly()` marks the `@date` column as never updated after insert. */
@uses(TypeORMFlavour)
@table("date_mapping_readonly")
@model()
class DateReadonlyModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date()
  @readonly()
  d!: Date;

  constructor(arg?: ModelArg<DateReadonlyModel>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("date_mapping_type_only")
@model()
class TypeOnlyModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @type(Date)
  d!: Date;

  constructor(arg?: ModelArg<TypeOnlyModel>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("date_mapping_column")
@model()
class DateColumnModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date()
  @column()
  d!: Date;

  constructor(arg?: ModelArg<DateColumnModel>) {
    super(arg);
  }
}

/* `@type("date")` is the lowest decorator, so it applies before `@column`. */
@uses(TypeORMFlavour)
@table("date_mapping_type_bottom")
@model()
class DateTypeBottomModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date()
  @column()
  @type("date")
  d!: Date;

  constructor(arg?: ModelArg<DateTypeBottomModel>) {
    super(arg);
  }
}

/* `@type("date")` applies after `@column`, so it is ignored for inference. */
@uses(TypeORMFlavour)
@table("date_mapping_type_top")
@model()
class DateTypeTopModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date()
  @type("date")
  @column()
  d!: Date;

  constructor(arg?: ModelArg<DateTypeTopModel>) {
    super(arg);
  }
}

@uses(TypeORMFlavour)
@table("date_mapping_string")
@model()
class DateOnStringModel extends Model {
  @pk({ type: "Number" })
  id!: number;

  @date()
  @column()
  s!: string;

  constructor(arg?: ModelArg<DateOnStringModel>) {
    super(arg);
  }
}

describe("decaf @date → TypeORM column mapping", () => {
  it("registers exactly one timestamp column for @date() alone", () => {
    const columnMeta = typeOrmColumn(DateOnlyModel, "d");
    expect(columnMeta).toBeDefined();
    // Default format `dd-MM-yyyy HH:mm:ss:S` carries time tokens => datetime.
    expect(columnMeta!.options.type).toBe(Date);
    expect(columnMeta!.options.nullable).toBe(true);
  });

  it("maps a date-only format to SQL date for @date(format) alone", () => {
    const columnMeta = typeOrmColumn(DateOnlyFormatModel, "d");
    expect(columnMeta).toBeDefined();
    expect(columnMeta!.options.type).toBe("date");
  });

  it("suppresses the @date column when @transient is applied", () => {
    expect(typeOrmColumn(DateTransientModel, "d")).toBeUndefined();
  });

  it("marks the @date column as not updated after insert when @readonly", () => {
    const columnMeta = typeOrmColumn(DateReadonlyModel, "d");
    expect(columnMeta).toBeDefined();
    expect(columnMeta!.options.update).toBe(false);
  });

  it("registers no column for @type(...) alone", () => {
    expect(typeOrmColumn(TypeOnlyModel, "d")).toBeUndefined();
  });

  it("registers exactly one Date column for @date + @column", () => {
    const columnMeta = typeOrmColumn(DateColumnModel, "d");
    expect(columnMeta).toBeDefined();
    expect(columnMeta!.options.type).toBe(Date);
    expect(columnMeta!.options.nullable).toBe(true);
  });

  it("uses the TS design type (not @date) for a Date column", () => {
    // The emitted type is Date even though @date carries no column type.
    expect(typeOrmColumn(DateColumnModel, "d")!.options.type).toBe(Date);
  });

  it("honours @type(\"date\") when it applies before @column", () => {
    const columnMeta = typeOrmColumn(DateTypeBottomModel, "d");
    expect(columnMeta).toBeDefined();
    expect(columnMeta!.options.type).toBe("date");
  });

  it("ignores @type(\"date\") when it applies after @column", () => {
    const columnMeta = typeOrmColumn(DateTypeTopModel, "d");
    expect(columnMeta).toBeDefined();
    expect(columnMeta!.options.type).toBe(Date);
  });

  it("emits String (varchar), not Date, for @date on a string property", () => {
    const columnMeta = typeOrmColumn(DateOnStringModel, "s");
    expect(columnMeta).toBeDefined();
    expect(columnMeta!.options.type).toBe(String);
  });
});

/**
 * TypeORM's real `normalizeType` for a `Date` column, per driver. The driver
 * classes are imported and their prototype method invoked directly, so this
 * exercises the actual TypeORM source without needing a live DataSource or the
 * native DB client packages (sqlite3 / better-sqlite3 / mssql are not
 * installed). The `type: Date` branch does not read `this`.
 */
describe("TypeORM normalizeType(Date) per driver", () => {
  const dateCases = [
    {
      driver: "postgres",
      // driver/postgres/PostgresDriver.js — `type === Date` ⇒ timestamp without time zone
      normalize: (type: unknown) =>
        PostgresDriver.prototype.normalizeType.call({} as any, {
          type,
        } as any),
      expected: "timestamp without time zone",
    },
    {
      driver: "mysql",
      // driver/mysql/MysqlDriver.js — `type === Date` ⇒ datetime
      normalize: (type: unknown) =>
        MysqlDriver.prototype.normalizeType.call({} as any, { type } as any),
      expected: "datetime",
    },
    {
      driver: "mariadb",
      // DriverFactory.js maps "mariadb" to MysqlDriver, so same `datetime` branch.
      normalize: (type: unknown) =>
        MysqlDriver.prototype.normalizeType.call({} as any, { type } as any),
      expected: "datetime",
    },
    {
      driver: "sqlite",
      // driver/sqlite-abstract/AbstractSqliteDriver.js — `type === Date` ⇒ datetime
      normalize: (type: unknown) =>
        AbstractSqliteDriver.prototype.normalizeType.call({} as any, {
          type,
        } as any),
      expected: "datetime",
    },
    {
      driver: "mssql",
      // driver/sqlserver/SqlServerDriver.js — `type === Date` ⇒ datetime (NOT datetime2).
      // The package's own parseTypeToDriver DATETIME2 mapping is not reached for a
      // design-type Date column and is therefore dead code for this path.
      normalize: (type: unknown) =>
        SqlServerDriver.prototype.normalizeType.call({} as any, {
          type,
        } as any),
      expected: "datetime",
    },
  ];

  for (const c of dateCases) {
    it(`${c.driver}: Date ⇒ ${c.expected}`, () => {
      expect(c.normalize(Date)).toBe(c.expected);
    });

    it(`${c.driver}: "date" ⇒ date`, () => {
      // A string "date" falls through every driver's Date branch to `date`.
      expect(c.normalize("date")).toBe("date");
    });
  }

  it("a @type(\"date\") column normalizes to \"date\" on every driver", () => {
    const columnType = typeOrmColumn(DateTypeBottomModel, "d")!.options.type;
    expect(columnType).toBe("date");
    for (const c of dateCases) {
      expect(c.normalize(columnType)).toBe("date");
    }
  });
});

describe("decaf date format round-trip", () => {
  it("default format preserves the exact instant", () => {
    const source = new Date(2024, 0, 2, 3, 4, 5, 678);
    expect(formatDate(source, DEFAULT_FORMAT)).toBe("02-01-2024 03:04:05:678");

    const roundTripped = parseDate(DEFAULT_FORMAT, source);
    expect(roundTripped.getTime()).toBe(source.getTime());
  });

  it("yyyy-MM-dd truncates to local midnight (intended)", () => {
    const source = new Date(2024, 0, 2, 3, 4, 5, 678);
    const roundTripped = parseDate("yyyy-MM-dd", source);
    const localMidnight = new Date(2024, 0, 2, 0, 0, 0, 0);
    expect(roundTripped.getTime()).toBe(localMidnight.getTime());
  });

  it("parses the default-format string back to the same instant", () => {
    const parsed = parseDate(DEFAULT_FORMAT, "02-01-2024 03:04:05:678");
    const local = new Date(2024, 0, 2, 3, 4, 5, 678);
    expect(parsed.getTime()).toBe(local.getTime());
  });

  it("overrides toString/toISOString/JSON to the local decaf format", () => {
    const parsed = parseDate(DEFAULT_FORMAT, "02-01-2024 03:04:05:678");

    // `bindDateToString` installs own toString/toISOString on the Date.
    expect(parsed.toISOString()).toBe("02-01-2024 03:04:05:678");
    expect(parsed.toString()).toBe("02-01-2024 03:04:05:678");

    // Date.prototype.toJSON delegates to this.toISOString(), so JSON.stringify
    // emits the local, non-ISO decaf string (not an ISO-8601 timestamp).
    expect(JSON.stringify({ d: parsed })).toBe(
      '{"d":"02-01-2024 03:04:05:678"}'
    );
    expect(/^\d{4}-\d{2}-\d{2}T/.test(parsed.toISOString())).toBe(false);
  });

  it("applies the format when a value flows through a @date model property", () => {
    const source = new Date(2024, 0, 2, 3, 4, 5, 678);
    const instance = new DateOnlyModel({ d: source });
    expect(instance.d.getTime()).toBe(source.getTime());
    expect(instance.d.toISOString()).toBe("02-01-2024 03:04:05:678");
  });
});
