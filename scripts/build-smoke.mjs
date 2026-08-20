/** 构建冒烟测试 bundle：node scripts/build-smoke.mjs && node scripts/smoke.cjs */
import { buildSync } from "esbuild";

buildSync({
  entryPoints: ["scripts/smoke.ts"],
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  outfile: "scripts/smoke.cjs",
});

console.log("smoke bundle built -> scripts/smoke.cjs");
