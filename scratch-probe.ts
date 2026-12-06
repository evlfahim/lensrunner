// Sentry probe: exercise the core API as documented in the README.
import {
  parseLevelFile,
  buildScene,
  trace,
  createRun,
  LEVEL_IDS,
  LEVEL_FILES,
  checkLevelSolvability,
} from "./packages/core/src/index.js";
import reflectionJson from "./packages/core/src/levels/reflection.json" with { type: "json" };

// 1. README snippet as written
const level = parseLevelFile(JSON.parse(JSON.stringify(reflectionJson)));
const scene = buildScene(level);
const beams = trace(scene);
console.log("beams:", beams.length);
const run = createRun(scene, { photonSpeed: 4 });
run.on("receiverLocked", (e) => console.log("locked", e));
run.on("runEnd", (e) => console.log("runEnd", e));
run.on("photonDied", (e) => console.log("photonDied", e));
run.advance(36000);
console.log("status:", run.state.status, "score:", run.state.score);

// 2. Determinism: two runs in lockstep
const a = createRun(scene, { photonSpeed: 4 });
const b = createRun(scene, { photonSpeed: 4 });
for (let i = 0; i < 500; i++) {
  a.step(1 / 60);
  b.step(1 / 60);
}
console.log("deterministic:", JSON.stringify(a.state) === JSON.stringify(b.state));

// 3. All levels solvable
LEVEL_FILES.forEach((doc, i) => {
  const report = checkLevelSolvability(doc);
  console.log(LEVEL_IDS[i], "solvable:", report.solvable, report.issues);
});

// 4. Bad input handling
try {
  parseLevelFile({ version: 2 });
} catch (e) {
  console.log("parseLevelFile threw on bad doc:", (e as Error).message);
}
try {
  buildScene(null as never);
} catch (e) {
  console.log("buildScene(null) threw:", (e as Error).message);
}