import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { it } from "@decaf-ts/for-testing";

const PACKAGE_ROOT = resolve(__dirname, "../..");
const PACKAGE_JSON = JSON.parse(
  readFileSync(resolve(PACKAGE_ROOT, "package.json"), "utf8")
) as {
  name: string;
  version: string;
  sideEffects?: unknown;
};

type ModuleKind = "cjs" | "esm";

function entryFor(kind: ModuleKind): string {
  const file = resolve(
    PACKAGE_ROOT,
    kind === "esm" ? "lib/esm/index.js" : "lib/cjs/index.cjs"
  );
  return kind === "esm" ? pathToFileURL(file).href : file;
}

function runFreshProbe(kind: ModuleKind): Record<string, unknown> {
  const entry = entryFor(kind);
  const script =
    kind === "esm"
      ? `
import { Metadata } from "@decaf-ts/decoration";
import { Adapter } from "@decaf-ts/core";
let flavourBefore;
try { flavourBefore = Adapter.currentFlavour; } catch { flavourBefore = null; }
const mod = await import(${JSON.stringify(entry)});
console.log(JSON.stringify({
  packageName: mod.PACKAGE_NAME,
  version: mod.VERSION,
  registeredVersion: Metadata.libraries()[mod.PACKAGE_NAME] ?? null,
  libraryKeys: Object.keys(Metadata.libraries()),
  flavourBefore,
  flavourAfter: Adapter.currentFlavour,
  flavourConstant: mod.TypeORMFlavour,
}));
`
      : `
const { Metadata } = require("@decaf-ts/decoration");
const { Adapter } = require("@decaf-ts/core");
let flavourBefore;
try { flavourBefore = Adapter.currentFlavour; } catch { flavourBefore = null; }
const mod = require(${JSON.stringify(entry)});
console.log(JSON.stringify({
  packageName: mod.PACKAGE_NAME,
  version: mod.VERSION,
  registeredVersion: Metadata.libraries()[mod.PACKAGE_NAME] ?? null,
  libraryKeys: Object.keys(Metadata.libraries()),
  flavourBefore,
  flavourAfter: Adapter.currentFlavour,
  flavourConstant: mod.TypeORMFlavour,
}));
`;
  const args =
    kind === "esm" ? ["--input-type=module", "-e", script] : ["-e", script];
  const output = execFileSync(process.execPath, args, {
    cwd: PACKAGE_ROOT,
    encoding: "utf8",
  });
  return JSON.parse(output.trim());
}

describe("for-typeorm import-time registration", () => {
  for (const kind of ["cjs", "esm"] as const) {
    it(`registers the package version and sets the TypeORM flavour on fresh ${kind} import`, () => {
      expect(existsSync(resolve(PACKAGE_ROOT, "lib"))).toBe(true);
      const probe = runFreshProbe(kind);
      expect(probe.packageName).toBe(PACKAGE_JSON.name);
      expect(probe.version).toBe(PACKAGE_JSON.version);
      expect(probe.registeredVersion).toBe(PACKAGE_JSON.version);
      expect(probe.libraryKeys).toContain(PACKAGE_JSON.name);
      expect(probe.flavourBefore).toBeNull();
      expect(probe.flavourAfter).toBe(probe.flavourConstant);
      expect(probe.flavourAfter).toBe("type-orm");
    });
  }

  it("keeps the import-time entry files declared in the truthful sideEffects array", () => {
    expect(Array.isArray(PACKAGE_JSON.sideEffects)).toBe(true);
    expect(PACKAGE_JSON.sideEffects).toEqual(
      expect.arrayContaining([
        "./lib/esm/index.js",
        "./lib/cjs/index.cjs",
        "./lib/esm/TypeORMAdapter.js",
        "./lib/cjs/TypeORMAdapter.cjs",
      ])
    );
    for (const entry of PACKAGE_JSON.sideEffects as string[]) {
      expect(existsSync(resolve(PACKAGE_ROOT, entry))).toBe(true);
    }
  });
});
