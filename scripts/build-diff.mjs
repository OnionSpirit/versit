import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

import { prepareViews } from "./views.mjs";

prepareViews();
const root = fileURLToPath(new URL("../", import.meta.url));
const dir = join(root, "crates", "diff-wasm");
// Keep absolute developer paths out of the committed module and Vite hashes.
// rust-src causes rustc to embed local standard-library paths in panic
// locations. Use the same virtual paths as a toolchain without rust-src.
const rustc = (...args) =>
  execFileSync("rustc", args, { cwd: dir, encoding: "utf8" }).trim();
const sysroot = rustc("--print", "sysroot");
const commit = rustc("-vV").match(/^commit-hash: ([a-f0-9]+)$/m)?.[1];
if (!commit) throw new Error("Cannot determine the Rust compiler revision");
const remap = [
  [resolve(root), "/versit"],
  [process.env.CARGO_HOME || join(homedir(), ".cargo"), "/cargo"],
  [process.env.RUSTUP_HOME || join(homedir(), ".rustup"), "/rustup"],
  [join(sysroot, "lib", "rustlib", "src", "rust"), `/rustc/${commit}`],
].map(([from, to]) => `--remap-path-prefix=${from}=${to}`);
const env = { ...process.env, CARGO_ENCODED_RUSTFLAGS: remap.join("\x1f") };
function run(command, args) {
  const child = spawnSync(command, args, { cwd: dir, stdio: "inherit", env });
  if (child.error) throw child.error;
  if (child.status !== 0) process.exit(child.status ?? 1);
}
run("cargo", [
  "build",
  "--release",
  "--locked",
  "--target",
  "wasm32-unknown-unknown",
  "--target-dir",
  join(dir, "target"),
]);
run("wasm-bindgen", [
  "--target",
  "web",
  "--remove-name-section",
  "--remove-producers-section",
  "--out-dir",
  join(root, "generated", "diff"),
  "--out-name",
  "diff",
  join(dir, "target", "wasm32-unknown-unknown", "release", "versit_diff.wasm"),
]);

// wasm_split_helpers stamps a global export with the Cargo manifest path.
// We ship one unsplit module. Normalize only this unused, fixed-width export
// name and reject ambiguous matches rather than touching code or data.
function normalizeSplitMarker(path) {
  const bytes = readFileSync(path);
  const markers = WebAssembly.Module.exports(
    new WebAssembly.Module(bytes),
  ).filter(
    ({ kind, name }) =>
      kind === "global" &&
      /^_WASM_SPLIT_MARKER_[0-9a-f]{16}version$/.test(name),
  );
  if (!markers.length) return;
  const { name } = markers[0];
  const offset = bytes.indexOf(name);
  if (
    markers.length !== 1 ||
    offset < 0 ||
    bytes.lastIndexOf(name) !== offset
  ) {
    throw new Error("Ambiguous WASM split marker");
  }
  bytes.write("_WASM_SPLIT_MARKER_0000000000000000version", offset, "ascii");
  writeFileSync(path, bytes);
}

normalizeSplitMarker(join(root, "generated", "diff", "diff_bg.wasm"));
