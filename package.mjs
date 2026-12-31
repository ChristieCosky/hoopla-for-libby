import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const manifest = JSON.parse(readFileSync("dist/manifest.json", "utf8"));
const name = `hoopla-for-libby-${manifest.version}`;
const icons = [...new Set(Object.values(manifest.icons))];
const runtime = [
  "manifest.json",
  "background.js",
  "content.js",
  "row.css",
  ...icons,
];
const source = [
  "README.md",
  "CHANGELOG.md",
  "build.mjs",
  "package.mjs",
  "manifest.json",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "src/row.css",
  ...readdirSync("src")
    .filter((file) => file.endsWith(".ts"))
    .map((file) => `src/${file}`),
  ...icons.map((path) => `src/${path}`),
];

function archive(filename, cwd, files) {
  const output = resolve(filename);
  execFileSync("tar", ["--format", "zip", "-cf", output, ...files], {
    cwd,
    stdio: "inherit",
  });
}

archive(`${name}.zip`, "dist", runtime);
archive(`${name}-source.zip`, ".", source);
