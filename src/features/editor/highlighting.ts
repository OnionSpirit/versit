import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";

export const editorHighlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: [tags.keyword, tags.modifier], color: "var(--mauve)" },
    { tag: tags.heading, color: "var(--accent)", fontWeight: "bold" },
    { tag: tags.strong, fontWeight: "bold" },
    { tag: tags.emphasis, fontStyle: "italic" },
    {
      tag: [tags.link, tags.url],
      color: "var(--teal)",
      textDecoration: "underline",
    },
    { tag: tags.monospace, color: "var(--peach)" },
    { tag: tags.propertyName, color: "var(--lavender)" },
    { tag: tags.string, color: "var(--green)" },
    { tag: [tags.number, tags.bool], color: "var(--peach)" },
    { tag: tags.comment, color: "var(--muted)", fontStyle: "italic" },
    {
      tag: [tags.function(tags.variableName), tags.typeName],
      color: "var(--blue)",
    },
  ]),
);
