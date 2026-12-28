import { build, context } from "esbuild";
import { copyFile } from "node:fs/promises";
const options = {
  entryPoints: ["src/background.ts", "src/content.ts", "src/row.css"],
  outdir: "dist",
  bundle: true,
  format: "iife",
  target: "firefox140",
};
if (process.argv.includes("--watch")) {
  const session = await context(options);
  await session.watch();
} else {
  await build(options);
}
await copyFile("manifest.json", "dist/manifest.json");
await copyFile("src/assets/hoopla.png", "dist/hoopla.png");
