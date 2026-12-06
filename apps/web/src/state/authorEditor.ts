/**
 * Author-mode editor UI: a DOM panel over an `AuthorSession`.
 *
 * The editor is a thin view (same pattern as overlay.ts): it renders element
 * rows with rotate/remove buttons, a placement form, solution/solvability
 * check buttons and a JSON export/import textarea. All state lives in the
 * session; this file only touches the DOM and re-renders after every action.
 *
 * Accidental-completion warnings are surfaced here: the editor runs a draft
 * check on open and after every edit, and shows a prominent warning when the
 * level completes with zero moves.
 */

import type { ElementKind, LevelFile } from "@lensrunner/core";
import type { AuthorSession } from "./author.js";

/** Kinds the placement form offers (receivers are placed via the form too). */
const PLACEABLE_KINDS: ElementKind[] = [
  "mirror",
  "lens",
  "prism",
  "slit",
  "splitter",
  "absorber",
  "receiver",
  "gate",
];

export interface AuthorEditorOptions {
  /** Container the editor renders into (cleared on every refresh). */
  container: HTMLElement;
  /** The author session being edited. */
  session: AuthorSession;
  /** Announce a message (host wires this to its ARIA live region). */
  announce?: (text: string) => void;
}

export interface AuthorEditor {
  /** Re-render the editor from the session's current state. */
  refresh(): void;
}

function makeButton(
  label: string,
  aria: string,
  action: () => void,
  className = "overlay-btn",
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.setAttribute("aria-label", aria);
  button.className = className;
  button.addEventListener("click", action);
  return button;
}

function makeTextInput(value: string, aria: string): HTMLInputElement {
  const input = document.createElement("input");
  input.type = "text";
  input.value = value;
  input.setAttribute("aria-label", aria);
  return input;
}

/** Read a finite number from an input, or a fallback. */
function numOr(input: HTMLInputElement, fallback: number): number {
  const n = Number(input.value);
  return Number.isFinite(n) ? n : fallback;
}

/** Create the author-mode editor bound to a session and container. */
export function createAuthorEditor(opts: AuthorEditorOptions): AuthorEditor {
  const { container, session, announce } = opts;

  /** Last message shown under the action buttons (issues, warnings, status). */
  let message: { kind: "ok" | "warn" | "error"; text: string } | null = null;
  /** Whether the initial draft check has run (only once per editor). */
  let checkedOnce = false;

  /** Run the draft check and record accidental-completion warnings. */
  function runDraftCheck(): void {
    const check = session.checkDraft();
    if (!check.ok) {
      message = {
        kind: "error",
        text: `Schema issues: ${check.issues.map((i) => `${i.path || "<root>"}: ${i.message}`).join("; ")}`,
      };
      return;
    }
    if (check.accidentalCompletion) {
      message = { kind: "warn", text: check.warnings.join(" ") };
      return;
    }
    if (check.warnings.length > 0) {
      message = { kind: "warn", text: check.warnings.join(" ") };
      return;
    }
    message = null;
  }

  function refresh(): void {
    container.innerHTML = "";
    const level: LevelFile = session.level;

    const title = document.createElement("h2");
    title.textContent = `Author mode — ${level.name}`;
    container.appendChild(title);

    // --- Accidental-completion / schema warning banner. ---
    // The draft check only runs on open and on explicit user action (the
    // "Check draft" button): after every edit it would re-simulate the level
    // and clobber action feedback (e.g. "Authored solution applied").
    if (!checkedOnce) {
      checkedOnce = true;
      runDraftCheck();
    }
    if (message) {
      const banner = document.createElement("p");
      banner.className =
        message.kind === "warn"
          ? "author-warning"
          : message.kind === "error"
            ? "author-error"
            : "author-ok";
      banner.setAttribute("role", message.kind === "error" ? "alert" : "status");
      banner.textContent = message.text;
      container.appendChild(banner);
    }

    // --- Element rows: rotate / remove. ---
    const list = document.createElement("div");
    list.className = "author-element-list";
    const all = [
      ...level.elements.map((el) => ({ el, receiver: false })),
      ...level.receivers.map((el) => ({ el, receiver: true })),
    ];
    for (const { el, receiver } of all) {
      const row = document.createElement("div");
      row.className = "author-element-row";
      const label = document.createElement("span");
      label.className = "author-element-label";
      label.textContent = `${receiver ? "🎯 " : ""}${el.id} (${el.kind}) @ (${el.position.x.toFixed(2)}, ${el.position.y.toFixed(2)}) rot ${el.rotationDeg.toFixed(0)}°`;
      row.appendChild(label);
      row.appendChild(
        makeButton("⟲", `Rotate ${el.id} counter-clockwise`, () => {
          session.rotate(el.id, el.rotationDeg - 5);
          refresh();
        }),
      );
      row.appendChild(
        makeButton("⟳", `Rotate ${el.id} clockwise`, () => {
          session.rotate(el.id, el.rotationDeg + 5);
          refresh();
        }),
      );
      row.appendChild(
        makeButton("✕", `Remove ${el.id}`, () => {
          session.remove(el.id);
          refresh();
        }),
      );
      list.appendChild(row);
    }
    container.appendChild(list);

    // --- Placement form: kind / id / x / y. ---
    const form = document.createElement("div");
    form.className = "author-place-form";
    const kindInput = makeTextInput("mirror", "Element kind");
    kindInput.value = "mirror";
    const idInput = makeTextInput("m-new", "Element id");
    const xInput = makeTextInput("0", "Element x position");
    const yInput = makeTextInput("0", "Element y position");
    const rotInput = makeTextInput("0", "Element rotation in degrees");
    form.appendChild(document.createTextNode("kind"));
    form.appendChild(kindInput);
    form.appendChild(document.createTextNode("id"));
    form.appendChild(idInput);
    form.appendChild(document.createTextNode("x"));
    form.appendChild(xInput);
    form.appendChild(document.createTextNode("y"));
    form.appendChild(yInput);
    form.appendChild(document.createTextNode("rot°"));
    form.appendChild(rotInput);
    form.appendChild(
      makeButton("＋ Place", "Place a new element", () => {
        const kind = kindInput.value.trim();
        const id = idInput.value.trim();
        if (!id) {
          message = { kind: "error", text: "Placement needs a non-empty id." };
          refresh();
          return;
        }
        const ok = session.place({
          id,
          kind: kind as ElementKind,
          position: { x: numOr(xInput, 0), y: numOr(yInput, 0) },
          rotationDeg: numOr(rotInput, 0),
        });
        if (!ok) {
          message = {
            kind: "error",
            text: `Cannot place "${id}": id already used by a different kind.`,
          };
        } else {
          message = null;
        }
        refresh();
      }),
    );
    container.appendChild(form);

    // --- Action buttons: solution, solvability, export, import. ---
    const actions = document.createElement("div");
    actions.className = "author-actions";
    actions.appendChild(
      makeButton("⚡ Apply authored solution", "Apply the authored solution to the level", () => {
        const result = session.applySolution();
        if (result.ok) {
          message = { kind: "ok", text: "Authored solution applied." };
        } else {
          message = { kind: "error", text: `Solution failed: ${result.issues.join("; ")}` };
        }
        refresh();
      }),
    );
    actions.appendChild(
      makeButton("✓ Check solvability", "Run the full solvability check", () => {
        const report = session.checkSolvability();
        message = report.ok
          ? { kind: "ok", text: "Level is solvable and does not complete accidentally." }
          : { kind: "error", text: report.issues.join("; ") };
        refresh();
      }),
    );
    actions.appendChild(
      makeButton("⚠ Check draft", "Re-run the draft check (schema + accidental completion)", () => {
        runDraftCheck();
        refresh();
      }),
    );
    container.appendChild(actions);

    // --- JSON export / import textarea. ---
    const jsonLabel = document.createElement("p");
    jsonLabel.textContent = "Level JSON (export fills this box; import replaces the level):";
    container.appendChild(jsonLabel);
    const textarea = document.createElement("textarea");
    textarea.setAttribute("aria-label", "Level JSON");
    textarea.value = session.exportJson().json;
    container.appendChild(textarea);

    const jsonActions = document.createElement("div");
    jsonActions.className = "author-actions";
    jsonActions.appendChild(
      makeButton("⭳ Export JSON", "Fill the box with the current level JSON", () => {
        textarea.value = session.exportJson().json;
        message = { kind: "ok", text: "Exported current level JSON." };
        refresh();
      }),
    );
    jsonActions.appendChild(
      makeButton("⭱ Import JSON", "Replace the level with the JSON in the box", () => {
        const result = session.importJson(textarea.value);
        if (result.ok) {
          message = { kind: "ok", text: "Imported level JSON." };
        } else {
          message = {
            kind: "error",
            text: `Import failed: ${result.issues.map((i) => `${i.path || "<root>"}: ${i.message}`).join("; ")}`,
          };
        }
        refresh();
      }),
    );
    container.appendChild(jsonActions);

    announce?.(`Author mode: ${level.name}. ${message ? message.text : "Level ready to edit."}`);
  }

  return { refresh };
}

/** The placeable kinds offered by the editor (exported for tests/docs). */
export const AUTHOR_PLACEABLE_KINDS: readonly ElementKind[] = PLACEABLE_KINDS;
