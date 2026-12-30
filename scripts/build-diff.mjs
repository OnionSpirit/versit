import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { homedir } from "node:os";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = join(root, "crates", "diff-wasm");
// Keep absolute developer paths out of the committed module and Vite hashes.
const remap = [
  [resolve(root), "/versit"],
  [process.env.CARGO_HOME || join(homedir(), ".cargo"), "/cargo"],
  [process.env.RUSTUP_HOME || join(homedir(), ".rustup"), "/rustup"],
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
