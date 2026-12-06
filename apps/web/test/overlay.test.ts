import { describe, expect, it, vi } from "vitest";
import { LEVEL_FILES, parseLevelFile, type LevelFile } from "@lensrunner/core";
import { createPersistence, createMemoryStorage } from "../src/state/persistence.js";
import { createGameMachine } from "../src/state/machine.js";
import { createOverlay } from "../src/state/overlay.js";

const levels: LevelFile[] = LEVEL_FILES.map((doc) => parseLevelFile(doc));

/**
 * Minimal DOM stubs: the overlay only uses createElement, appendChild,
 * innerHTML, hidden, style, textContent, addEventListener and disabled.
 */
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
      // Record attributes so tests can find controls (e.g. aria-label).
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

/** Install a minimal `document` global for the overlay tests. */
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
          return child;
        },
      };
      return node as unknown as Text;
    },
  };
  vi.stubGlobal("document", doc);
}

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
  const entered: string[] = [];
  const overlay = createOverlay({
    nodes,
    machine,
    levels,
    onEnterRun: (level) => entered.push(level.id),
  });
  overlay.refresh();
  return { machine, nodes, overlay, entered, persistence };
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

/**
 * Find a checkbox toggle (a label whose first child is an input and whose
 * text node contains `text`), depth-first.
 */
function findToggle(root: HTMLElement, text: string): HTMLElement | undefined {
  for (const child of root.children) {
    if (child.tagName === "LABEL") {
      const input = child.children[0];
      const label = child.children.find((c) => c.tagName === "#text");
      if (input?.tagName === "INPUT" && label?.textContent.includes(text)) return child;
    }
    const found = findToggle(child, text);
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

describe("overlay screens", () => {
  installDocumentStub();

  it("shows the title screen first and hides the game UI", () => {
    const { nodes, overlay } = boot();
    expect(nodes.root.hidden).toBe(false);
    expect(nodes.canvas.style.display).toBe("none");
    expect(findButton(nodes.root, "Start")).toBeDefined();
    overlay.refresh(); // no-op when the screen did not change
  });

  it("Start → level select with locked levels disabled", () => {
    const { nodes, machine } = boot();
    findButton(nodes.root, "Start")!.click();
    expect(machine.state.screen).toBe("levelSelect");
    const playFirst = findButton(nodes.root, levels[0].name);
    const playSecond = findButton(nodes.root, levels[1].name);
    expect(playFirst).toBeDefined();
    expect(playFirst!.disabled).toBe(false);
    expect(playSecond!.disabled).toBe(true); // locked
  });

  it("playing a level hides the overlay and shows the game UI", () => {
    const { nodes, machine, entered } = boot();
    findButton(nodes.root, "Start")!.click();
    findButton(nodes.root, levels[0].name)!.click();
    expect(machine.state.screen).toBe("running");
    expect(nodes.root.hidden).toBe(true);
    expect(nodes.canvas.style.display).toBe("");
    expect(entered).toEqual([levels[0].id]);
  });

  it("pause screen offers resume and quit", () => {
    const { nodes, machine, overlay } = boot();
    findButton(nodes.root, "Start")!.click();
    findButton(nodes.root, levels[0].name)!.click();
    machine.pause();
    overlay.refresh();
    expect(nodes.root.hidden).toBe(false);
    expect(findButton(nodes.root, "Resume")).toBeDefined();
    findButton(nodes.root, "Resume")!.click();
    expect(machine.state.screen).toBe("running");
    expect(nodes.root.hidden).toBe(true);
  });

  it("unlock-all toggle unlocks every level", () => {
    const { nodes, machine, overlay } = boot();
    findButton(nodes.root, "Start")!.click();
    const toggle = findToggle(nodes.root, "Unlock all levels");
    expect(toggle).toBeDefined();
    const input = toggle!.children[0] as unknown as {
      checked: boolean;
      change(): void;
      tagName: string;
    };
    expect(input.tagName).toBe("INPUT");
    input.checked = true;
    input.change();
    expect(machine.state.settings.unlockAll).toBe(true);
    expect(machine.isUnlocked(levels[levels.length - 1].id)).toBe(true);
    overlay.refresh();
    const last = findButton(nodes.root, levels[levels.length - 1].name);
    expect(last!.disabled).toBe(false);
  });

  it("teacher-mode toggles persist physics overlay and large text", () => {
    const { nodes, machine, overlay, persistence } = boot();
    findButton(nodes.root, "Start")!.click();

    const overlayToggle = findToggle(nodes.root, "Physics overlay");
    expect(overlayToggle).toBeDefined();
    const overlayInput = overlayToggle!.children[0] as unknown as {
      checked: boolean;
      change(): void;
    };
    overlayInput.checked = true;
    overlayInput.change();
    expect(machine.state.settings.physicsOverlay).toBe(true);
    expect(persistence.loadSettings().physicsOverlay).toBe(true);

    const largeToggle = findToggle(nodes.root, "Large text");
    expect(largeToggle).toBeDefined();
    const largeInput = largeToggle!.children[0] as unknown as {
      checked: boolean;
      change(): void;
    };
    largeInput.checked = true;
    largeInput.change();
    expect(machine.state.settings.largeText).toBe(true);
    expect(persistence.loadSettings().largeText).toBe(true);

    // The toggles survive a rebuild (refresh re-renders from settings).
    overlay.refresh();
    const rebuilt = findToggle(nodes.root, "Physics overlay");
    const rebuiltInput = rebuilt!.children[0] as unknown as { checked: boolean };
    expect(rebuiltInput.checked).toBe(true);
  });

  it("mute toggle and audio mix sliders drive the persisted settings", () => {
    const { nodes, machine, overlay, persistence } = boot();
    findButton(nodes.root, "Start")!.click();

    // Mute checkbox.
    const muteToggle = findToggle(nodes.root, "Mute audio");
    expect(muteToggle).toBeDefined();
    const muteInput = muteToggle!.children[0] as unknown as {
      checked: boolean;
      change(): void;
    };
    muteInput.checked = true;
    muteInput.change();
    expect(machine.state.settings.muted).toBe(true);
    expect(persistence.loadSettings().muted).toBe(true);

    // Mix sliders: find range inputs by aria-label via a depth-first walk.
    const findSlider = (label: string): HTMLElement | undefined => {
      const walk = (el: HTMLElement): HTMLElement | undefined => {
        for (const child of el.children) {
          if (child.tagName === "INPUT" && child.type === "range" && child._aria === label) {
            return child;
          }
          const found = walk(child);
          if (found) return found;
        }
        return undefined;
      };
      return walk(nodes.root);
    };
    // The stub records setAttribute values on `_aria` for range inputs.
    const master = findSlider("Master volume");
    const ambience = findSlider("Ambience volume");
    const effects = findSlider("Effects volume");
    expect(master).toBeDefined();
    expect(ambience).toBeDefined();
    expect(effects).toBeDefined();
    (master as unknown as { value: string }).value = "0.35";
    master!.change();
    (ambience as unknown as { value: string }).value = "0.15";
    ambience!.change();
    (effects as unknown as { value: string }).value = "0.75";
    effects!.change();
    const settings = persistence.loadSettings();
    expect(settings.masterVolume).toBeCloseTo(0.35);
    expect(settings.ambienceVolume).toBeCloseTo(0.15);
    expect(settings.effectsVolume).toBeCloseTo(0.75);
    // Mute survived the slider changes.
    expect(persistence.loadSettings().muted).toBe(true);

    // Sliders reflect persisted values after a rebuild.
    overlay.refresh();
    const rebuiltMaster = findSlider("Master volume");
    expect((rebuiltMaster as unknown as { value: string }).value).toBe("0.35");
  });

  it("results screen shows stars and criteria after a win", () => {
    const { nodes, machine, overlay } = boot();
    findButton(nodes.root, "Start")!.click();
    findButton(nodes.root, levels[0].name)!.click();
    machine.finishRun({
      levelId: levels[0].id,
      won: true,
      score: {
        stars: 2,
        score: 1200,
        time: 12,
        criteria: { won: true, underPar: true, cleanBeam: false },
      },
      time: 12,
    });
    overlay.refresh();
    expect(nodes.root.hidden).toBe(false);
    expect(findText(nodes.root, "Level complete!")).toBeDefined();
    expect(findButton(nodes.root, "Next level")).toBeDefined();
    expect(findButton(nodes.root, "Retry")).toBeDefined();
    expect(nodes.status!.textContent).toContain("2 stars");
  });

  it("finale screen appears after the campaign and returns to title", () => {
    const { nodes, machine, overlay, persistence } = boot();
    for (const level of levels) {
      persistence.recordRun(level.id, { stars: 3, score: 100, time: 5 });
    }
    machine.start();
    overlay.refresh();
    expect(machine.state.screen).toBe("finale");
    expect(findText(nodes.root, "Campaign complete")).toBeDefined();
    expect(nodes.status!.textContent).toContain("18"); // 6 levels × 3 stars
    findButton(nodes.root, "Back to title")!.click();
    expect(machine.state.screen).toBe("title");
  });
});
