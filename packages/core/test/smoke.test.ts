import { describe, expect, it } from "vitest";
import { CORE_VERSION, createRng } from "../src/index.js";

describe("@lensrunner/core smoke", () => {
  it("exposes the engine version", () => {
    expect(CORE_VERSION).toBe("0.1.0");
  });

  it("produces deterministic output for the same seed", () => {
    const a = createRng(42);
    const b = createRng(42);
    const seqA = [a(), a(), a()];
    const seqB = [b(), b(), b()];
    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
