import { LEVEL_FILES, LEVEL_IDS, checkLevelSolvability } from "./packages/core/src/index.js";
LEVEL_FILES.forEach((doc, i) => {
  const r = checkLevelSolvability(doc);
  console.log(LEVEL_IDS[i], "ok:", r.ok, "issues:", r.issues, "solutionStatus:", r.solutionState?.status, "untouchedStatus:", r.untouchedState?.status);
});
