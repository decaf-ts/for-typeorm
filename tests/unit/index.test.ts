import { it } from "@decaf-ts/for-testing";
import { Metadata } from "@decaf-ts/decoration";
import * as entry from "../../src";

describe("package entrypoint", () => {
  it("exposes version constants without registering the library on import", () => {
    expect(entry.PACKAGE_NAME).toBe("##PACKAGE##");
    expect(entry.VERSION).toBe("##VERSION##");
    expect(Metadata.libraries()[entry.PACKAGE_NAME]).toBeUndefined();
  });
});
