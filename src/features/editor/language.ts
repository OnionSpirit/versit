import { cpp } from "@codemirror/lang-cpp";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { yaml } from "@codemirror/lang-yaml";
import { StreamLanguage } from "@codemirror/language";
import { toml } from "@codemirror/legacy-modes/mode/toml";

export function language(path: string) {
  const name = path.split("/").pop() ?? path;
  const ext = name.includes(".") ? name.split(".").pop()?.toLowerCase() : "";
  if (ext === "rs") return rust();
  if (
    ["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"].includes(ext ?? "")
  )
    return javascript({
      typescript: ["ts", "mts", "cts", "tsx"].includes(ext ?? ""),
      jsx: ext === "jsx" || ext === "tsx",
    });
  if (
    [
      "c",
      "h",
      "cpp",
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
    ].includes(ext ?? "")
  )
    return cpp();
  if (["py", "pyw", "pyi"].includes(ext ?? "")) return python();
  if (ext === "json") return json();
  if (ext === "yaml" || ext === "yml") return yaml();
  if (ext === "toml") return StreamLanguage.define(toml);
  if (ext === "md" || ext === "markdown") return markdown();
  return [];
}
