// The JSX files are the single source for the layout and its typed bindings.
// Lower literal tags, attributes and text into Rust Leptos views before Cargo.
// Keep expressions (including event handlers) in their original lexical scope.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "generated/diff");
const src = join(root, "src");
const tags = new Set(
  "article aside b button code datalist details dialog div fieldset footer form h1 h2 h3 header hr input label li main nav ol option p pre progress section select small span strong summary textarea time ul".split(
    " ",
  ),
);
const attr = /^(className|role|title|placeholder|aria-[a-z-]+|data-[a-z-]+)$/;
const literal = (value) =>
  JSON.stringify(value).replace(/\\u([0-9a-f]{4})/gi, "\\u{$1}");
function layout(tag, bindings) {
  const name = tag.text;
  const fixed = [];
  const dynamic = [];
  let text = null;
  const spread = bindings.properties.some(ts.isSpreadAssignment);
  for (const p of bindings.properties) {
    if (
      !spread &&
      ts.isPropertyAssignment(p) &&
      ts.isStringLiteral(p.initializer)
    ) {
      const key = p.name.text;
      if (attr.test(key)) {
        fixed.push(
          (key === "className" ? "class" : key) +
            "=" +
            literal(p.initializer.text),
        );
        continue;
      }
      if (key === "children" && !["option", "textarea"].includes(name)) {
        text = literal(p.initializer.text);
        continue;
      }
    }
    dynamic.push(p);
  }
  const open = [name, ...fixed].join(" ");
  const view =
    text === null
      ? "<" + open + "/>"
      : "<" + open + ">{" + text + "}</" + name + ">";
  const id = createHash("sha256").update(view).digest().readUInt32LE();
  return { id, view, dynamic };
}

function compile(file, source, accept) {
  const transform = (context) => {
    const f = context.factory;
    function visit(node) {
      node = ts.visitEachChild(node, visit, context);
      if (
        !ts.isCallExpression(node) ||
        !ts.isIdentifier(node.expression) ||
        !/^_jsx(s)?$/.test(node.expression.text)
      )
        return node;
      const [tag, bindings, ...args] = node.arguments;
      if (
        !ts.isStringLiteral(tag) ||
        !tags.has(tag.text) ||
        !ts.isObjectLiteralExpression(bindings)
      )
        return node;
      const { id, view, dynamic } = layout(tag, bindings);
      if (!accept(id, view)) return node;
      return f.updateCallExpression(node, node.expression, node.typeArguments, [
        f.createNumericLiteral(id),
        f.updateObjectLiteralExpression(bindings, dynamic),
        ...args,
      ]);
    }
    return (file) => ts.visitNode(file, visit);
  };
  return ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      jsx: ts.JsxEmit.ReactJSX,
      jsxImportSource: "@ui",
      newLine: ts.NewLineKind.LineFeed,
    },
    transformers: { after: [transform] },
  }).outputText;
}

export function prepareViews() {
  const templates = new Map();
  let count = 0;
  for (const file of ts.sys.readDirectory(src, [".tsx"]).sort()) {
    if (file.endsWith(".test.tsx")) continue;
    compile(file, readFileSync(file, "utf8"), (id, view) => {
      if (templates.has(id) && templates.get(id) !== view)
        throw Error("Duplicate Leptos view id");
      templates.set(id, view);
      count++;
      return true;
    });
  }
  if (!count) throw Error("No Leptos templates compiled.");
  const match = [...templates]
    .sort(([a], [b]) => a - b)
    .map(([id, view]) => id + " => (*view! { " + view + " }.build()).clone(),")
    .join("\n");
  const code = `// Generated from src/**/*.tsx. Never add repository or IPC data here.
use leptos::prelude::*;
pub(super) fn element(id:u32) -> web_sys::Element {
let el=match id {
${match}
_=>unreachable!("Unknown desktop template"),
};
// An empty Leptos child has a placeholder. Dynamic children manage their own.
if let Some(first)=el.first_child() && first.node_type()==web_sys::Node::COMMENT_NODE {
    let _=el.remove_child(&first);
}
el
}
`;
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, "views.rs"), code);
  writeFileSync(join(output, "views.json"), JSON.stringify([...templates]));
  console.log(
    "Compiled",
    count,
    "elements into",
    templates.size,
    "Leptos templates",
  );
}

export function views() {
  let compiled;
  return {
    name: "versit-leptos",
    enforce: "pre",
    config() {
      return {
        resolve: {
          alias: {
            "@ui-test": join(root, "tests/render.ts"),
            "@ui": join(root, "src/ui"),
          },
        },
      };
    },
    transform(source, id) {
      if (
        !id.endsWith(".tsx") ||
        id.endsWith(".test.tsx") ||
        relative(src, resolve(id)).startsWith("..")
      )
        return;
      compiled ??= new Map(
        JSON.parse(readFileSync(join(output, "views.json"), "utf8")),
      );
      // During HMR, new templates can use dynamic bindings until the WASM rebuild.
      const code = compile(id, source, (key, value) => {
        if (compiled.get(key) === value) return true;
        if (process.env.NODE_ENV === "production")
          this.error("Leptos templates are stale. Run pnpm build:wasm.");
        return false;
      });
      return { code, map: null };
    },
  };
}
