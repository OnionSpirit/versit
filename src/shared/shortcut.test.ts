import { expect, it } from "vitest";
import { physicalShortcut, shortcutKey } from "./shortcut";

it.each([
  ["KeyS", "ы", "s"],
  ["KeyF", "а", "f"],
  ["KeyZ", "y", "z"],
  ["KeyY", "z", "y"],
  ["KeyA", "q", "a"],
  ["Slash", ".", "/"],
  ["BracketLeft", "х", "["],
])("uses physical %s for %s", (code, key, expected) => {
  const event = new KeyboardEvent("keydown", { code, key, ctrlKey: true });
  expect(physicalShortcut(event)?.key).toBe(expected);
  expect(event.key).toBe(key);
  expect(
    physicalShortcut(
      new KeyboardEvent("keydown", { code, key: expected, ctrlKey: true }),
    ),
  ).toBeNull();
});
it("preserves modifiers and leaves typing, composition and AltGr alone", () => {
  const init = { code: "KeyK", key: "Л", shiftKey: true };
  const shifted = physicalShortcut(
    new KeyboardEvent("keydown", { ...init, ctrlKey: true }),
  );
  expect(shifted?.key).toBe("K");
  expect(shifted?.ctrlKey && shifted?.shiftKey).toBe(true);
  expect(shortcutKey(new KeyboardEvent("keydown", init))).toBeNull();
  expect(
    shortcutKey(
      new KeyboardEvent("keydown", {
        ...init,
        ctrlKey: true,
        isComposing: true,
      }),
    ),
  ).toBeNull();
  expect(
    shortcutKey(
      new KeyboardEvent("keydown", {
        ...init,
        ctrlKey: true,
        altKey: true,
        modifierAltGraph: true,
      }),
    ),
  ).toBeNull();
});
