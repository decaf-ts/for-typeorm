import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { it } from "@decaf-ts/for-testing";

const PACKAGE_ROOT = path.resolve(__dirname, "../..");

const EXPECTED_SIDE_EFFECTS = [
  "./lib/esm/index.js",
  "./lib/cjs/index.cjs",
  "./lib/esm/TypeORMAdapter.js",
  "./lib/cjs/TypeORMAdapter.cjs",
];

function sourceModuleForEntry(entry: string): string | undefined {
  if (entry.startsWith("./lib/esm/")) {
    return entry
      .replace("./lib/esm/", "./src/")
      .replace(/\.js$/, ".ts");
  }
  if (entry.startsWith("./lib/cjs/")) {
    return entry
      .replace("./lib/cjs/", "./src/")
      .replace(/\.cjs$/, ".ts");
  }
  return undefined;
}

describe("sideEffects manifest", () => {
  const manifest = JSON.parse(
    readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8")
  ) as { sideEffects?: unknown };

  it("declares the intentional import-time entries as an array", () => {
    expect(Array.isArray(manifest.sideEffects)).toBe(true);
    expect(manifest.sideEffects).toEqual(
      expect.arrayContaining(EXPECTED_SIDE_EFFECTS)
    );
  });

  it("maps every declared entry to a built file or source module", () => {
    expect(Array.isArray(manifest.sideEffects)).toBe(true);
    for (const entry of manifest.sideEffects as string[]) {
      const builtPath = path.resolve(PACKAGE_ROOT, entry);
      if (existsSync(builtPath)) continue;
      const sourceModule = sourceModuleForEntry(entry);
      expect(sourceModule).toBeDefined();
      expect(
        existsSync(path.resolve(PACKAGE_ROOT, sourceModule as string))
      ).toBe(true);
    }
  });

  it("sets the TypeORM flavour when the package root is imported", () => {
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { Adapter } = require("@decaf-ts/core");
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const entry = require("../../src");
      expect(Adapter.currentFlavour).toBe(entry.TypeORMFlavour);
    });
  });
});
