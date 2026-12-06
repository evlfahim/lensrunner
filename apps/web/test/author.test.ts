/**
 * Step 16: author-mode tests.
 *
 * Covers:
 *  - the pure `AuthorSession` (create/edit/apply-solution/export/import/
 *    draft-check/solvability-check),
 *  - `checkDraft` accidental-completion detection,
 *  - the DOM editor UI (element rows, placement form, solution/solvability
 *    buttons, JSON export/import, warning banners),
 *  - the state machine's author screen transitions,
 *  - the overlay's author-mode entry points (title + level select).
 */

import { describe, expect, it, vi } from "vitest";
import { LEVEL_FILES, parseLevelFile, type LevelFile } from "@lensrunner/core";
import { createPersistence, createMemoryStorage } from "../src/state/persistence.js";
import { createGameMachine } from "../src/state/machine.js";
import { createOverlay } from "../src/state/overlay.js";
import { createAuthorSession, checkDraft } from "../src/state/author.js";
import { createAuthorEditor } from "../src/state/authorEditor.js";

const levels: LevelFile[] = LEVEL_FILES.map((doc) => parseLevelFile(doc));
const reflection = levels.find((l) => l.chapter === "reflection") ?? levels[0];

// ---------------------------------------------------------------------------
// Minimal DOM stubs (same shape as overlay.test.ts)
// ---------------------------------------------------------------------------

function makeElement(tag = "div"): HTMLElement {
  const listeners = new Map<string, Array<() => void>>();
  const el = {
    tagName: tag.toUpperCase(),
    children: [] as HTMLElement[],
    style: {} as Record<string, string>,
    hidden: false,
    disabled: false,
    checked: false,
    type: "",
    className: "",
    textContent: "",
    value: "",
    min: "",
    max: "",
    step: "",
    _innerHTML: "",
    get innerHTML() {
      return el._innerHTML;
    },
    set innerHTML(value: string) {
      el._innerHTML = value;
      if (value === "") el.children.length = 0;
    },
    appendChild(child: HTMLElement) {
      el.children.push(child);
      return child;
    },
    addEventListener(kind: string, fn: () => void) {
      const list = listeners.get(kind) ?? [];
      list.push(fn);
      listeners.set(kind, list);
    },
    setAttribute(name: string, value: string) {
      (el as unknown as Record<string, unknown>)[`_attr_${name}`] = value;
      if (name === "aria-label") {
        (el as unknown as Record<string, unknown>)._aria = value;
      }
    },
    click() {
      for (const fn of listeners.get("click") ?? []) fn();
    },
    change() {
      for (const fn of listeners.get("change") ?? []) fn();
    },
  };
  return el as unknown as HTMLElement;
}

function installDocumentStub(): void {
  const doc = {
    createElement: (tag: string) => makeElement(tag),
    createTextNode: (text: string) => {
      const node = {
        tagName: "#text",
        textContent: text,
        children: [] as HTMLElement[],
        appendChild(child: HTMLElement) {
          node.children.push(child);
          return node;
        },
      };
      return node as unknown as Text;
    },
  };
  vi.stubGlobal("document", doc);
}

/** Find the first button whose label contains `text` (depth-first). */
function findButton(root: HTMLElement, text: string): HTMLButtonElement | undefined {
  for (const child of root.children) {
    if (child.tagName === "BUTTON" && child.textContent.includes(text)) return child;
    const found = findButton(child, text);
    if (found) return found;
  }
  return undefined;
}

/** Find the first element (any tag) whose text contains `text` (depth-first). */
function findText(root: HTMLElement, text: string): HTMLElement | undefined {
  if (root.textContent.includes(text)) return root;
  for (const child of root.children) {
    const found = findText(child, text);
    if (found) return found;
  }
  return undefined;
}

/** Find the first element (any tag) whose aria-label matches (depth-first). */
function findByAria(root: HTMLElement, aria: string): HTMLElement | undefined {
  if ((root as unknown as { _aria?: string })._aria === aria) return root;
  for (const child of root.children) {
    const found = findByAria(child, aria);
    if (found) return found;
  }
  return undefined;
}

/** Find the first textarea (depth-first). */
function findTextarea(root: HTMLElement): HTMLTextAreaElement | undefined {
  for (const child of root.children) {
    if (child.tagName === "TEXTAREA") return child;
    const found = findTextarea(child);
    if (found) return found;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// AuthorSession (pure)
// ---------------------------------------------------------------------------

describe("author: session", () => {
  it("starts from a deep copy of the level document", () => {
    const before = JSON.stringify(reflection);
    const session = createAuthorSession(reflection);
    session.move("m1", { x: 99, y: 99 });
    expect(reflection.elements[0].position).toEqual({ x: 2, y: 3 });
    expect(session.level.elements[0].position).toEqual({ x: 99, y: 99 });
    expect(JSON.stringify(reflection)).toBe(before);
  });

  it("throws on an invalid level document", () => {
    expect(() => createAuthorSession({ nope: true })).toThrow(/invalid level file/);
  });

  it("places, moves, rotates and removes elements", () => {
    const session = createAuthorSession(reflection);
    expect(
      session.place({
        id: "l1",
        kind: "lens",
        position: { x: 4, y: 0 },
        rotationDeg: 0,
      }),
    ).toBe(true);
    expect(session.level.elements.some((el) => el.id === "l1")).toBe(true);
    // A receiver-kind place routes into the receivers list.
    expect(
      session.place({
        id: "rx2",
        kind: "receiver",
        position: { x: 8, y: 0 },
        rotationDeg: 0,
      }),
    ).toBe(true);
    expect(session.level.receivers.some((el) => el.id === "rx2")).toBe(true);
    expect(session.move("l1", { x: 5, y: 1 })).toBe(true);
    expect(session.rotate("l1", 30)).toBe(true);
    expect(session.remove("l1")).toBe(true);
    expect(session.remove("ghost")).toBe(false);
    expect(session.move("ghost", { x: 0, y: 0 })).toBe(false);
  });

  it("refuses to place an id already used by a different kind", () => {
    const session = createAuthorSession(reflection);
    expect(
      session.place({
        id: "m1",
        kind: "lens",
        position: { x: 0, y: 0 },
        rotationDeg: 0,
      }),
    ).toBe(false);
    // Same kind replaces in place.
    expect(
      session.place({
        id: "m1",
        kind: "mirror",
        position: { x: 1, y: 1 },
        rotationDeg: 90,
      }),
    ).toBe(true);
    expect(session.level.elements.find((el) => el.id === "m1")?.rotationDeg).toBe(90);
  });

  it("applies the authored solution to the live level", () => {
    const session = createAuthorSession(reflection);
    const result = session.applySolution();
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    const m1 = session.level.elements.find((el) => el.id === "m1")!;
    expect(m1.position).toEqual({ x: 4, y: 0 });
    expect(m1.rotationDeg).toBe(45);
  });

  it("reports a broken authored solution instead of throwing", () => {
    const session = createAuthorSession(reflection);
    session.remove("m1");
    const result = session.applySolution();
    expect(result.ok).toBe(false);
    expect(result.issues.join(" ")).toContain("unknown element id: m1");
  });

  it("exports pretty JSON that re-imports cleanly", () => {
    const session = createAuthorSession(reflection);
    session.rotate("m1", 15);
    const exported = session.exportJson().json;
    expect(exported).toContain("\n");
    const fresh = createAuthorSession(reflection);
    const imported = fresh.importJson(exported);
    expect(imported.ok).toBe(true);
    expect(fresh.level.elements[0].rotationDeg).toBe(15);
  });

  it("import reports schema issues without touching the level", () => {
    const session = createAuthorSession(reflection);
    const before = JSON.stringify(session.level);
    const bad = session.importJson("{ not json");
    expect(bad.ok).toBe(false);
    expect(bad.issues.length).toBeGreaterThan(0);
    const wrongVersion = session.importJson(JSON.stringify({ ...reflection, version: 2 }));
    expect(wrongVersion.ok).toBe(false);
    expect(JSON.stringify(session.level)).toBe(before);
  });

  it("checkSolvability passes for the shipped reflection level", () => {
    const session = createAuthorSession(reflection);
    const report = session.checkSolvability();
    expect(report.ok).toBe(true);
    expect(report.issues).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// checkDraft: accidental completion
// ---------------------------------------------------------------------------

describe("author: checkDraft", () => {
  it("flags a level that completes with zero moves", () => {
    const doc: LevelFile = {
      version: 1,
      id: "unit/accidental",
      name: "Accidental",
      emitter: {
        id: "src",
        kind: "emitter",
        position: { x: 0, y: 0 },
        rotationDeg: 0,
        params: { beamWidth: 0, intensity: 1, channels: "R" },
      },
      elements: [],
      receivers: [
        {
          id: "rx1",
          kind: "receiver",
          position: { x: 5, y: 0 },
          rotationDeg: 0,
          params: { radius: 0.6, channels: "R", minIntensity: 0.1 },
        },
      ],
      hints: ["a", "b", "c"],
      solution: { moves: [] },
    };
    const check = checkDraft(doc);
    expect(check.ok).toBe(true);
    expect(check.accidentalCompletion).toBe(true);
    expect(check.warnings.join(" ")).toContain("zero moves");
  });

  it("does not flag a well-formed level", () => {
    const check = checkDraft(reflection);
    expect(check.ok).toBe(true);
    expect(check.accidentalCompletion).toBe(false);
    expect(check.warnings).toEqual([]);
  });

  it("reports schema issues without simulating", () => {
    const check = checkDraft({ version: 1 });
    expect(check.ok).toBe(false);
    expect(check.issues.length).toBeGreaterThan(0);
    expect(check.accidentalCompletion).toBe(false);
  });

  it("session.checkDraft mirrors checkDraft on the live level", () => {
    const session = createAuthorSession(reflection);
    // Move the mirror into the beam path pointing at the receiver: the level
    // now completes with zero moves.
    session.move("m1", { x: 4, y: 0 });
    session.rotate("m1", 45);
    const check = session.checkDraft();
    expect(check.accidentalCompletion).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Editor UI (DOM stubs)
// ---------------------------------------------------------------------------

describe("author: editor UI", () => {
  installDocumentStub();

  function bootEditor(doc: LevelFile = reflection) {
    const session = createAuthorSession(doc);
    const container = makeElement("section");
    const announced: string[] = [];
    const editor = createAuthorEditor({
      container,
      session,
      announce: (text) => announced.push(text),
    });
    editor.refresh();
    return { session, container, editor, announced };
  }

  /**
   * The DOM stub does not aggregate child textContent, so search the
   * announced messages (the editor's live-region output) for banner text.
   */
  function expectAnnounced(announced: string[], text: string): void {
    expect(announced.some((m) => m.includes(text))).toBe(true);
  }

  it("renders one row per element and receiver", () => {
    const { container } = bootEditor();
    expect(findText(container, "m1 (mirror)")).toBeDefined();
    expect(findText(container, "rx1 (receiver)")).toBeDefined();
  });

  it("rotate buttons update the session and re-render", () => {
    const { container, session } = bootEditor();
    const rotate = findButton(container, "⟳");
    expect(rotate).toBeDefined();
    rotate!.click();
    expect(session.level.elements[0].rotationDeg).toBe(5);
    expect(findText(container, "rot 5°")).toBeDefined();
  });

  it("remove buttons delete the element", () => {
    const { container, session } = bootEditor();
    const remove = findButton(container, "✕");
    expect(remove).toBeDefined();
    remove!.click();
    expect(session.level.elements.length).toBe(0);
    expect(findText(container, "m1 (mirror)")).toBeUndefined();
  });

  it("the placement form adds an element", () => {
    const { container, session } = bootEditor();
    const place = findButton(container, "＋ Place");
    expect(place).toBeDefined();
    place!.click();
    expect(session.level.elements.some((el) => el.id === "m-new")).toBe(true);
    expect(findText(container, "m-new (mirror)")).toBeDefined();
  });

  it("apply-solution button applies the authored solution", () => {
    const { container, session, announced } = bootEditor();
    findButton(container, "Apply authored solution")!.click();
    const m1 = session.level.elements.find((el) => el.id === "m1")!;
    expect(m1.rotationDeg).toBe(45);
    // The success banner is announced through the live region.
    expectAnnounced(announced, "Authored solution applied");
  });

  it("solvability check reports success for the shipped level", () => {
    const { container, announced } = bootEditor();
    findButton(container, "Check solvability")!.click();
    expectAnnounced(announced, "Level is solvable");
  });

  it("surfaces an accidental-completion warning banner", () => {
    const doc: LevelFile = {
      version: 1,
      id: "unit/accidental",
      name: "Accidental",
      emitter: {
        id: "src",
        kind: "emitter",
        position: { x: 0, y: 0 },
        rotationDeg: 0,
        params: { beamWidth: 0, intensity: 1, channels: "R" },
      },
      elements: [],
      receivers: [
        {
          id: "rx1",
          kind: "receiver",
          position: { x: 5, y: 0 },
          rotationDeg: 0,
          params: { radius: 0.6, channels: "R", minIntensity: 0.1 },
        },
      ],
      hints: ["a", "b", "c"],
      solution: { moves: [] },
    };
    const { container } = bootEditor(doc);
    const warning = findText(container, "zero moves");
    expect(warning).toBeDefined();
    expect(warning!.className).toBe("author-warning");
  });

  it("export fills the textarea; import replaces the level", () => {
    const { container, session, announced } = bootEditor();
    const textarea = findTextarea(container)!;
    expect(textarea.value).toContain('"id"');
    // Edit the JSON and import it back.
    const doc = JSON.parse(textarea.value) as LevelFile;
    doc.name = "Renamed Level";
    textarea.value = JSON.stringify(doc);
    findButton(container, "Import JSON")!.click();
    expect(session.level.name).toBe("Renamed Level");
    expectAnnounced(announced, "Imported level JSON");
  });

  it("import failure surfaces an error banner", () => {
    const { container, announced } = bootEditor();
    const textarea = findTextarea(container)!;
    textarea.value = "{ broken";
    findButton(container, "Import JSON")!.click();
    expectAnnounced(announced, "Import failed");
  });
});

// ---------------------------------------------------------------------------
// Machine + overlay integration
// ---------------------------------------------------------------------------

describe("author: machine and overlay", () => {
  installDocumentStub();

  function boot() {
    const storage = createMemoryStorage();
    const persistence = createPersistence(storage);
    const machine = createGameMachine({ levels, persistence });
    const nodes = {
      root: makeElement("section"),
      canvas: makeElement("canvas"),
      toolbar: makeElement("div"),
      touchBar: makeElement("div"),
      status: makeElement("p"),
    };
    const overlay = createOverlay({ nodes, machine, levels });
    overlay.refresh();
    return { machine, nodes, overlay };
  }

  it("machine enters and exits the author screen", () => {
    const { machine } = boot();
    expect(machine.enterAuthor("nope")).toBe(false);
    expect(machine.enterAuthor(reflection.id)).toBe(true);
    expect(machine.state.screen).toBe("author");
    expect(machine.state.currentLevelId).toBe(reflection.id);
    machine.exitAuthor();
    expect(machine.state.screen).toBe("levelSelect");
  });

  it("title screen offers an author-mode entry", () => {
    const { nodes, machine } = boot();
    const button = findButton(nodes.root, "Author mode");
    expect(button).toBeDefined();
    button!.click();
    expect(machine.state.screen).toBe("author");
    expect(findText(nodes.root, "Author mode —")).toBeDefined();
  });

  it("level select rows offer an edit button that opens the editor", () => {
    const { nodes, machine } = boot();
    findButton(nodes.root, "Start")!.click();
    // The edit button's aria-label is "Edit <level name> in author mode".
    const edit = findByAria(nodes.root, `Edit ${reflection.name} in author mode`) as
      HTMLButtonElement | undefined;
    expect(edit).toBeDefined();
    (edit as HTMLButtonElement).click();
    expect(machine.state.screen).toBe("author");
    expect(findText(nodes.root, "m1 (mirror)")).toBeDefined();
  });

  it("the author screen renders the editor and a back button", () => {
    const { nodes, machine, overlay } = boot();
    machine.enterAuthor(reflection.id);
    overlay.refresh();
    expect(nodes.root.hidden).toBe(false);
    expect(findButton(nodes.root, "Back to level select")).toBeDefined();
    expect(findText(nodes.root, "m1 (mirror)")).toBeDefined();
    findButton(nodes.root, "Back to level select")!.click();
    expect(machine.state.screen).toBe("levelSelect");
  });
});
