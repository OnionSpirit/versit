import { invoke } from "@tauri-apps/api/core";
import { afterEach, expect, it, vi } from "vitest";
import { history } from "./history";
import { decodePatch } from "./patchTransport";
import { repositories } from "./repository";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => vi.clearAllMocks());

function frame(patch = '@@ -1 +1 @@\r\n-\told \\"\n+🦀 новое\0\n', extra = {}) {
  const encoder = new TextEncoder();
  const header = encoder.encode(JSON.stringify({ message: null, ...extra }));
  const text = encoder.encode(patch);
  const bytes = new Uint8Array(8 + header.length + text.length);
  bytes.set([86, 80, 84, 49]);
  new DataView(bytes.buffer).setUint32(4, header.length, true);
  bytes.set(header, 8);
  bytes.set(text, 8 + header.length);
  return bytes.buffer;
}
const oid = "a".repeat(40);
function pending<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

it("decodes raw UTF-8 patches and preserves metadata without changing source bytes", () => {
  const text = '@@ -1 +1 @@\r\n-\told \\"\n+🦀 новое\0\n';
  expect(
    decodePatch(frame(text, { fingerprint: "version", message: "large 🦀" })),
  ).toEqual({
    patch: text,
    message: "large 🦀",
    fingerprint: "version",
  });
  expect(decodePatch(frame("\uFEFFline"))).toEqual({
    patch: "\uFEFFline",
    message: null,
  });
  expect(decodePatch(frame(""))).toEqual({ patch: "", message: null });
});

it("accepts the byte-array fallback used by the macOS message bridge", () => {
  expect(decodePatch(Array.from(new Uint8Array(frame("mac 🦀"))))).toEqual({
    patch: "mac 🦀",
    message: null,
  });
  expect(() => decodePatch([86, 80, 84, 49, 0, 0, 0, 0, 256])).toThrow(
    "format",
  );
});

it("rejects malformed, truncated and invalid UTF-8 responses", () => {
  expect(() => decodePatch(new ArrayBuffer(7))).toThrow("format");
  const truncated = frame();
  new DataView(truncated).setUint32(4, 0xfffffff0, true);
  expect(() => decodePatch(truncated)).toThrow("incomplete");
  expect(() => decodePatch(frame("", { message: 0 }))).toThrow("metadata");
  expect(() => decodePatch(frame("", { fingerprint: null }))).toThrow(
    "metadata",
  );
  const invalid = frame("x");
  new Uint8Array(invalid)[invalid.byteLength - 1] = 0xff;
  expect(() => decodePatch(invalid)).toThrow();
});

it("coalesces only an active identical immutable commit diff and releases successful results", async () => {
  const request = pending<ArrayBuffer>();
  vi.mocked(invoke).mockReturnValueOnce(request.promise);
  const a = history.diff("repo", oid, null, "file");
  const b = history.diff("repo", oid, null, "file");
  expect(invoke).toHaveBeenCalledTimes(1);
  request.resolve(frame());
  const [first, second] = await Promise.all([a, b]);
  expect(first).toEqual(second);
  expect(first).not.toBe(second);
  vi.mocked(invoke).mockResolvedValueOnce(frame("new read"));
  expect((await history.diff("repo", oid, null, "file")).patch).toBe(
    "new read",
  );
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("never coalesces different repositories, paths, full modes, parents, or unresolved refs", async () => {
  vi.mocked(invoke).mockResolvedValue(frame());
  await Promise.all([
    history.diff("repo", oid, null, "file"),
    history.diff("other", oid, null, "file"),
    history.diff("repo", "b".repeat(40), null, "file"),
    history.diff("repo", oid, null, "other"),
    history.diff("repo", oid, null, "file", true),
    history.diff("repo", oid, "b".repeat(64), "file"),
    history.diff("repo", "HEAD", null, "file"),
    history.diff("repo", "HEAD", null, "file"),
  ]);
  expect(invoke).toHaveBeenCalledTimes(8);
});

it("releases rejected reads and never retries them automatically", async () => {
  const request = pending<ArrayBuffer>();
  vi.mocked(invoke).mockReturnValueOnce(request.promise);
  const first = history.diff("repo", oid, null, "file");
  const second = history.diff("repo", oid, null, "file");
  const error = { code: "wrongWindow", message: "Unavailable" };
  request.reject(error);
  expect(await Promise.allSettled([first, second])).toEqual([
    { status: "rejected", reason: error },
    { status: "rejected", reason: error },
  ]);
  expect(invoke).toHaveBeenCalledTimes(1);
  vi.mocked(invoke).mockResolvedValueOnce(frame());
  await history.diff("repo", oid, null, "file");
  expect(invoke).toHaveBeenCalledTimes(2);
});

it("keeps working-copy reads separate and forwards every snapshot token", async () => {
  vi.mocked(invoke).mockResolvedValue(
    frame("work", { fingerprint: "checked" }),
  );
  const root = { repoId: "repo", generation: "5" };
  const [a, b] = await Promise.all([
    repositories.diff(root, "file", "unstaged"),
    repositories.diff(root, "file", "unstaged"),
  ]);
  expect(a.fingerprint).toBe("checked");
  expect(b).toEqual(a);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith("read_diff", {
    ...root,
    fileId: "file",
    layer: "unstaged",
    full: false,
  });
});
