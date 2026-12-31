import { build, context } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import manifest from "./manifest.json" with { type: "json" };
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
for (const icon of new Set(Object.values(manifest.icons))) {
  const destination = join(options.outdir, icon);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(join("src", icon), destination);
}
await copyFile("manifest.json", join(options.outdir, "manifest.json"));
