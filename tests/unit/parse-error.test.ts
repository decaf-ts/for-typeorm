import { it } from "@decaf-ts/for-testing";
import {
  BaseError,
  ConflictError,
  InternalError,
  NotFoundError,
} from "@decaf-ts/db-decorators";
import { TypeORMAdapter } from "../../src";

const parseError = (TypeORMAdapter as any).parseError.bind(TypeORMAdapter) as (
  err: Error | string,
  reason?: string
) => BaseError;

describe("TypeORMAdapter.parseError", () => {
  it("passes an existing decaf error through unchanged", () => {
    const original = new ConflictError("dup");
    expect(parseError(original)).toBe(original);
  });

  it("walks driverError/cause chains and MySQL codes to ConflictError", () => {
    const mysqlDriver = Object.assign(
      new Error("Duplicate entry 'x' for key 'PRIMARY'"),
      { code: "ER_DUP_ENTRY", errno: 1062 }
    );
    const mysqlWrapped = Object.assign(new Error("Query failed"), {
      driverError: mysqlDriver,
    });
    expect(parseError(mysqlWrapped)).toBeInstanceOf(ConflictError);

    const mysqlErrnoless = Object.assign(new Error("Query failed"), {
      cause: { message: "driver failure", errno: 1062 },
    });
    expect(parseError(mysqlErrnoless)).toBeInstanceOf(ConflictError);

    const postgresWrapped = Object.assign(new Error("Query failed"), {
      driverError: Object.assign(new Error("driver failure"), {
        code: "23505",
      }),
    });
    expect(parseError(postgresWrapped)).toBeInstanceOf(ConflictError);
  });

  it("walks wrapped driver codes to NotFoundError", () => {
    const postgresWrapped = Object.assign(new Error("Query failed"), {
      driverError: Object.assign(new Error("driver failure"), {
        code: "42P01",
      }),
    });
    expect(parseError(postgresWrapped)).toBeInstanceOf(NotFoundError);

    const mysqlWrapped = Object.assign(new Error("Query failed"), {
      cause: { message: "driver failure", code: "ER_NO_SUCH_TABLE" },
    });
    expect(parseError(mysqlWrapped)).toBeInstanceOf(NotFoundError);
  });

  it("preserves message-only PostgreSQL state codes", () => {
    expect(parseError(new Error("23505"))).toBeInstanceOf(ConflictError);
    expect(parseError(new Error("42P01"))).toBeInstanceOf(NotFoundError);
  });

  it("falls back to InternalError for an unrecognized error", () => {
    expect(parseError(new Error("something odd"))).toBeInstanceOf(
      InternalError
    );
  });
});
