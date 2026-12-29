import { expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree } from "@codemirror/language";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import { language } from "./language";

function highlighted(path: string, doc: string) {
  const state = EditorState.create({ doc, extensions: [language(path)] });
  const tree = ensureSyntaxTree(state, doc.length, 1000);
  const tokens: string[] = [];
  if (tree)
    highlightTree(tree, classHighlighter, (from, to) =>
      tokens.push(doc.slice(from, to)),
    );
  return tokens;
}

it.each([
  ["main.c", "int main() { return 7; }", "return"],
  ["main.cpp", "class Widget { public: int size; };", "class"],
  ["main.py", "def hello():\n    return 7\n", "def"],
  ["main.js", 'const message = "hello";', "const"],
  ["main.ts", "interface Widget { size: number }", "interface"],
  ["main.rs", "fn main() { let x = 7; }", "fn"],
  ["config.json", '{"name": "hello"}', '"hello"'],
  ["config.toml", '[project]\nname = "hello"', '"hello"'],
  ["config.yaml", 'name: "hello"\n', '"hello"'],
  ["config.yml", 'name: "hello"\n', '"hello"'],
  ["README.md", "# Hello\n", "Hello"],
])("highlights syntax in %s", (path, doc, token) => {
  expect(highlighted(path, doc).join(" ")).toContain(token);
});

it.each([
  "h",
  "cc",
  "cxx",
  "c++",
  "hpp",
  "hh",
  "hxx",
  "h++",
  "ipp",
  "tpp",
  "inl",
  "cu",
  "cuh",
])("recognizes C/C++ .%s files", (ext) => {
  expect(highlighted("src/main." + ext, "int value = 7;")).toContain("7");
});
it.each(["pyw", "pyi", "PY"])("recognizes Python .%s files", (ext) => {
  expect(highlighted("src/main." + ext, "def hello(): pass")).toContain("def");
});
it.each(["mjs", "cjs", "jsx"])("recognizes JavaScript .%s files", (ext) => {
  expect(highlighted("src/main." + ext, 'const message = "hello";')).toContain(
    "const",
  );
});
it.each(["mts", "cts", "tsx"])("recognizes TypeScript .%s files", (ext) => {
  expect(
    highlighted("src/main." + ext, "interface Widget { size: number }"),
  ).toContain("interface");
});
it("leaves unknown extensions and extensionless files as plain text", () => {
  expect(highlighted("notes.txt", "const message = 7;")).toEqual([]);
  expect(highlighted("folder.ts/README", "interface Widget {}")).toEqual([]);
});

it.each(["jsx", "tsx"])("highlights JSX tags in .%s files", (ext) => {
  expect(
    highlighted(
      "src/component." + ext,
      'const element = <Widget title="hello" />;',
    ),
  ).toContain("Widget");
});
