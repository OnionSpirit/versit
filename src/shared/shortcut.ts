// US positions are the names used by CodeMirror's shortcuts, not text input.
const punctuation: Record<string, [string, string, number]> = {
  BracketLeft: ["[", "{", 219],
  BracketRight: ["]", "}", 221],
  Backslash: ["\\", "|", 220],
  Slash: ["/", "?", 191],
};

export function shortcutKey(event: KeyboardEvent) {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.getModifierState("AltGraph") ||
    !(event.ctrlKey || event.metaKey || event.altKey)
  )
    return null;
  const { code, shiftKey } = event;
  if (!code || code === "Unidentified") return event.key;
  if (/^Key[A-Z]$/.test(code))
    return shiftKey ? code[3] : code[3].toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code[5];
  return punctuation[code]?.[shiftKey ? 1 : 0] ?? null;
}

export function physicalShortcut(event: KeyboardEvent) {
  const key = shortcutKey(event);
  if (!key || key === event.key) return null;
  const shortcut = new KeyboardEvent("keydown", {
    key,
    code: event.code,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
  });
  // CodeMirror uses keyCode to distinguish Shift-Mod-z from Mod-z.
  Object.defineProperty(shortcut, "keyCode", {
    value: punctuation[event.code]?.[2] ?? key.toUpperCase().charCodeAt(0),
  });
  return shortcut;
}
