/**
 * Level files: shipped campaign levels as pure JSON documents.
 *
 * Every file in this directory is validated and proven solvable by the
 * solvability harness (`packages/core/test/solvability.test.ts`):
 *  - the schema gate passes,
 *  - the authored solution locks every receiver,
 *  - the untouched level does not accidentally complete.
 */

import reflection from "./reflection.json";
import refraction from "./refraction.json";
import focus from "./focus.json";
import dispersion from "./dispersion.json";
import tir from "./tir.json";
import mixed from "./mixed.json";

/** Every shipped level file, in campaign order. */
export const LEVEL_FILES: ReadonlyArray<unknown> = [
  reflection,
  refraction,
  focus,
  dispersion,
  tir,
  mixed,
];

/** Level ids in campaign order. */
export const LEVEL_IDS: readonly string[] = LEVEL_FILES.map((doc) => {
  const id = (doc as { id?: unknown }).id;
  return typeof id === "string" ? id : "<unknown>";
});
