export type PatchLine = {
  kind: "context" | "add" | "remove" | "note";
  text: string;
  oldNumber: number | null;
  newNumber: number | null;
};
export type Hunk = { fileHeader: string; header: string; lines: PatchLine[] };
export function parsePatch(patch: string, fullContext = false) {
  const hunks: Hunk[] = [];
  const metadata: string[] = [];
  let oldNumber = 0,
    newNumber = 0,
    add = 0,
    del = 0;
  let truncated = false;
  let hunk: Hunk | undefined;
  let fileHeader = "";
  // Ordinary previews can contain thousands of tiny selectable hunks.
  // A full diff has continuous context, virtualized in PatchViewer, and
  // is already bounded by the 2 MiB response limit in Rust.
  const source = (fullContext ? patch : patch.slice(0, 1_000_000)).split("\n");
  if (!fullContext && (patch.length > 1_000_000 || source.length > 12000)) {
    truncated = true;
    if (source.length > 12000) source.length = 12000;
  }
  for (const raw of source) {
    if (raw.startsWith("diff --git ")) {
      hunk = undefined;
      fileHeader = raw.slice(0, 8000);
    }
    const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (match) {
      oldNumber = Number(match[1]);
      newNumber = Number(match[2]);
      hunk = { header: raw.slice(0, 8000), lines: [], fileHeader };
      hunks.push(hunk);
      continue;
    }

    const shorten = !fullContext && raw.length > 8000;
    if (shorten) truncated = true;
    const text = shorten
      ? raw.slice(1, 8000) + " … [line truncated]"
      : raw.slice(1);
    if (hunk && raw.startsWith(" ")) {
      hunk.lines.push({
        kind: "context",
        text,
        oldNumber: oldNumber++,
        newNumber: newNumber++,
      });
    } else if (hunk && raw.startsWith("+")) {
      add++;
      hunk.lines.push({
        kind: "add",
        text,
        oldNumber: null,
        newNumber: newNumber++,
      });
    } else if (hunk && raw.startsWith("-")) {
      del++;
      hunk.lines.push({
        kind: "remove",
        text,
        oldNumber: oldNumber++,
        newNumber: null,
      });
    } else if (hunk && raw.startsWith("\\")) {
      hunk.lines.push({
        kind: "note",
        text: "No newline at end of file",
        oldNumber: null,
        newNumber: null,
      });
    } else if (!hunk && raw) {
      metadata.push(raw.slice(0, 8000));
    }
  }
  return {
    hunks,
    metadata,
    add,
    del,
    truncated,
    multiple:
      metadata.filter((value) => value.startsWith("diff --git ")).length > 1,
  };
}

export function pairedLines(
  lines: PatchLine[],
): [PatchLine | null, PatchLine | null][] {
  const pairs: [PatchLine | null, PatchLine | null][] = [];
  for (let i = 0; i < lines.length;) {
    const row = lines[i];
    if (row.kind === "context" || row.kind === "note") {
      pairs.push([row, row]);
      i++;
      continue;
    }
    const removed: PatchLine[] = [],
      added: PatchLine[] = [];
    while (
      i < lines.length &&
      lines[i].kind !== "context" &&
      lines[i].kind !== "note"
    ) {
      (lines[i].kind === "remove" ? removed : added).push(lines[i++]);
    }
    for (let j = 0; j < Math.max(removed.length, added.length); j++)
      pairs.push([removed[j] ?? null, added[j] ?? null]);
  }
  return pairs;
}
