import { invoke } from "@tauri-apps/api/core";
import type { Patch } from "./repository";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Rust emits VPT1, a little-endian header length, JSON metadata, then raw UTF-8.
// This retains the component-facing Patch contract without JSON-escaping source.
export function decodePatch(buffer: ArrayBuffer | number[]): Patch {
  // Tauri uses a byte array when WebKit falls back to its postMessage bridge.
  if (
    Array.isArray(buffer) &&
    buffer.some((byte) => !Number.isInteger(byte) || byte < 0 || byte > 255)
  ) {
    throw new Error("The diff response format is invalid.");
  }
  const bytes = new Uint8Array(buffer);
  if (
    bytes.length < 8 ||
    bytes[0] !== 86 ||
    bytes[1] !== 80 ||
    bytes[2] !== 84 ||
    bytes[3] !== 49
  ) {
    throw new Error("The diff response format is invalid.");
  }
  const length = new DataView(bytes.buffer).getUint32(4, true);
  if (length > bytes.length - 8) {
    throw new Error("The diff response metadata is incomplete.");
  }
  const header: unknown = JSON.parse(
    decoder.decode(bytes.subarray(8, 8 + length)),
  );
  if (
    !header ||
    typeof header !== "object" ||
    !("message" in header) ||
    (header.message !== null && typeof header.message !== "string") ||
    ("fingerprint" in header && typeof header.fingerprint !== "string")
  ) {
    throw new Error("The diff response metadata is invalid.");
  }
  return {
    patch: decoder.decode(bytes.subarray(8 + length)),
    message: header.message,
    ...("fingerprint" in header && typeof header.fingerprint === "string"
      ? { fingerprint: header.fingerprint }
      : {}),
  };
}

export const patchRead = (command: string, args: Record<string, unknown>) =>
  invoke<ArrayBuffer | number[]>(command, args).then(decodePatch);

// This map belongs to this WebView's module instance. Only immutable OIDs may
// share an active Git read. Working-copy and branch-ref reads always revalidate.
// Settled values and failures are never cached, and writes never enter this map.
const activeCommits = new Map<string, Promise<Patch>>();
const oid = (value: unknown) =>
  typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value);
export function commitPatchRead(args: {
  repoId: string;
  oid: string;
  parent: string | null;
  fileId: string;
  full: boolean;
}): Promise<Patch> {
  if (!oid(args.oid) || (args.parent !== null && !oid(args.parent))) {
    return patchRead("commit_diff", args);
  }
  const key = JSON.stringify([
    args.repoId,
    args.oid,
    args.parent,
    args.fileId,
    args.full,
  ]);
  let pending = activeCommits.get(key);
  if (!pending) {
    const request = patchRead("commit_diff", args);
    pending = request.finally(() => {
      activeCommits.delete(key);
    });
    activeCommits.set(key, pending);
  }
  // Callers receive independent metadata objects while sharing immutable text.
  return pending.then((patch) => ({ ...patch }));
}
