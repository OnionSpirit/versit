// Keep offsets in the current CodeMirror document. Never reconstruct the
// result from the index: it may already contain manual conflict resolutions.
export type Block = { from: number; to: number; ours: string; theirs: string };
export function blocks(text: string) {
  const markers = [
    ...text.matchAll(/^(<{7,}|\|{7,}|={7,}|>{7,})(?: [^\n]*)?(?:\n|$)/gm),
  ];
  const result: Block[] = [];
  for (let i = 0; i < markers.length;) {
    const start = markers[i++];
    if (start[1][0] !== "<") return [];
    const size = start[1].length;
    const base = markers[i]?.[1] === "|".repeat(size) ? markers[i++] : null;
    const middle = markers[i++];
    const end = markers[i++];
    if (middle?.[1] !== "=".repeat(size) || end?.[1] !== ">".repeat(size))
      return [];
    result.push({
      from: start.index,
      to: end.index + end[0].length,
      ours: text.slice(start.index + start[0].length, (base ?? middle).index),
      theirs: text.slice(middle.index + middle[0].length, end.index),
    });
  }
  return result;
}
