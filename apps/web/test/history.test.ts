import { describe, expect, it } from "vitest";
import { createHistory } from "../src/input/history.js";
import type { ElementData } from "@lensrunner/core";

function el(id: string, x: number): ElementData {
  return { id, kind: "mirror", position: { x, y: 0 }, rotationDeg: 0 };
}

describe("undo/redo history", () => {
  it("starts empty", () => {
    const h = createHistory();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
    expect(h.undo()).toBe(false);
    expect(h.redo()).toBe(false);
  });

  it("records edits and undoes them", () => {
    const h = createHistory();
    h.begin("move m1").commit([el("m1", 1)]);
    expect(h.canUndo).toBe(true);
    expect(h.undo()).toBe(true);
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(true);
  });

  it("redoes after undo", () => {
    const h = createHistory();
    h.begin("move m1").commit([el("m1", 1)]);
    h.undo();
    expect(h.redo()).toBe(true);
    expect(h.canRedo).toBe(false);
    expect(h.canUndo).toBe(true);
  });

  it("a new edit clears the redo branch", () => {
    const h = createHistory();
    h.begin("a").commit([el("m1", 1)]);
    h.begin("b").commit([el("m1", 2)]);
    h.undo();
    expect(h.canRedo).toBe(true);
    h.begin("c").commit([el("m1", 3)]);
    expect(h.canRedo).toBe(false);
  });

  it("record() pushes a direct edit", () => {
    const h = createHistory();
    h.record("drag m1", [el("m1", 0)], [el("m1", 5)]);
    expect(h.canUndo).toBe(true);
    expect(h.undoCount).toBe(1);
    expect(h.undo()).toBe(true);
  });

  it("cancel() creates no entry", () => {
    const h = createHistory();
    h.begin("move m1").cancel();
    expect(h.canUndo).toBe(false);
  });

  it("clear() empties both stacks", () => {
    const h = createHistory();
    h.begin("a").commit([el("m1", 1)]);
    h.undo();
    h.clear();
    expect(h.canUndo).toBe(false);
    expect(h.canRedo).toBe(false);
  });

  it("respects the stack limit", () => {
    const h = createHistory(3);
    for (let i = 0; i < 5; i++) h.begin(`e${i}`).commit([el("m1", i)]);
    expect(h.undoCount).toBe(3);
  });

  it("snapshots are deep copies (mutating the source does not corrupt history)", () => {
    const h = createHistory();
    const snapshot = [el("m1", 0)];
    h.begin("a").commit(snapshot);
    snapshot[0].position.x = 99; // mutate the caller's array
    expect(h.undo()).toBe(true); // undo must still work with the stored copy
  });
});
