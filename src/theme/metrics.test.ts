import { afterEach, expect, it, vi } from "vitest";
import { readRadius } from "./metrics";

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty("--radius-medium");
});

it("uses the CSS token pool when a renderer has no computed custom properties", () => {
  expect([
    readRadius("weak"),
    readRadius("medium"),
    readRadius("strong"),
  ]).toEqual([3, 10, 16]);
});

it("uses live overrides, including square corners, and rejects invalid geometry", () => {
  for (const [value, expected] of [
    ["6px", 6],
    ["0px", 0],
    ["-1px", 10],
    ["invalid", 10],
  ] as const) {
    document.documentElement.style.setProperty("--radius-medium", value);
    expect(readRadius("medium")).toBe(expected);
  }
});

it("can obtain source values without a document", () => {
  vi.stubGlobal("document", undefined);
  expect(readRadius("medium")).toBe(10);
});

it("uses the shared scale for spacing and corners across application styles", () => {
  const sheets = import.meta.glob<string>("../**/*.css", {
    eager: true,
    query: "?raw",
    import: "default",
  });
  const pool = sheets["./metrics.css"] ?? sheets["../theme/metrics.css"];
  expect(pool).toContain("--space-8:");
  const violations: string[] = [];
  for (const [file, text] of Object.entries(sheets)) {
    const css = text.replace(/\/\*[^]*?\*\//g, "");
    for (const [, token] of css.matchAll(
      /var\((--(?:space-\d+|radius-[\w-]+))\b/g,
    )) {
      if (!pool.includes(token + ":")) violations.push(file + " uses " + token);
    }
    if (text === pool) continue;
    const declarations = css.matchAll(
      /(?:^|[;{])\s*((?:scroll-)?(?:padding|margin|inset)(?:-[\w-]+)?|(?:row-|column-)?gap|text-indent|border(?:-\w+)*-radius|--(?:space-\d+|radius-[\w-]+)):\s*([^;}]+)/gm,
    );
    for (const [, key, value] of declarations) {
      if (
        /\b[\d.]*[1-9][\d.]*(?:px|rem|em)\b/.test(value) ||
        key.startsWith("--")
      )
        violations.push(file + " " + key + ": " + value);
    }
  }
  expect(violations).toEqual([]);
});
