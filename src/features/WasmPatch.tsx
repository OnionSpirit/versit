import { memo, useLayoutEffect, useRef, useState } from "react";
import type { PatchDocument } from "../../generated/diff/diff.js";
import { diffEngine } from "./diffEngine";
import { parsePatch } from "./patch";

type Summary = {
  files: string[];
  hunks: {
    file: number | null;
    header: string;
    unified: number;
    split: number;
  }[];
  metadata: string[];
  multiple: boolean;
  truncated: boolean;
  add: number;
  del: number;
};

type BrowserModel = ReturnType<typeof parsePatch>;
type NativeHunk = {
  header: string;
  fileHeader: string;
  index: number;
  doc: PatchDocument;
  split: number;
  unified: number;
};
type Model = Omit<BrowserModel, "hunks"> & {
  hunks: (NativeHunk | BrowserModel["hunks"][number])[];
  engine?: "leptos";
};

function describe(doc: PatchDocument): Model {
  const { files, hunks, ...summary }: Summary = JSON.parse(doc.summary());
  return {
    ...summary,
    engine: "leptos",
    hunks: hunks.map(({ file, ...hunk }, index) => ({
      ...hunk,
      doc,
      index,
      fileHeader: file === null ? "" : files[file],
    })),
  };
}

// A document is owned by an effect, never by a speculative React render.
// Changing split mode, a checkbox, or a toolbar does not parse the patch again.
export function usePatchDocument(patch: string, full: boolean) {
  const [active, setActive] = useState<{
    patch: string;
    full: boolean;
    model: Model;
  } | null>(null);
  useLayoutEffect(() => {
    let closed = false;
    let doc: PatchDocument | undefined;
    function prepare(Engine: typeof PatchDocument | null) {
      if (closed) return;
      if (Engine) {
        try {
          doc = new Engine(patch, full);
          setActive({ patch, full, model: describe(doc) });
          return;
        } catch {
          doc?.free();
          doc = undefined;
        }
      }
      setActive({ patch, full, model: parsePatch(patch, full) });
    }
    const engine = patch ? diffEngine() : null;
    if (engine instanceof Promise) void engine.then(prepare);
    else prepare(engine);
    return () => {
      closed = true;
      doc?.free();
    };
  }, [patch, full]);
  return active?.patch === patch && active.full === full ? active.model : null;
}

export const WasmLines = memo(function WasmLines({
  hunk,
  start,
  count,
  split,
}: {
  hunk: NativeHunk;
  start: number;
  count: number;
  split: boolean;
}) {
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const page = hunk.doc.mount(node.current!, hunk.index, split, start, count);
    return () => page.free();
  }, [hunk, start, count, split]);
  return <div ref={node} data-renderer="leptos" />;
});
