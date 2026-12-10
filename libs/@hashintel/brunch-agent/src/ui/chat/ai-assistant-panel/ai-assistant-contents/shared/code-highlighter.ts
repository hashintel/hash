import { createHighlighter } from "@pierre/highlights/core";
import css from "@pierre/highlights/langs/css";
import diff from "@pierre/highlights/langs/diff";
import html from "@pierre/highlights/langs/html";
import json from "@pierre/highlights/langs/json";
import markdown from "@pierre/highlights/langs/markdown";
import python from "@pierre/highlights/langs/python";
import shellscript from "@pierre/highlights/langs/shellscript";
import sql from "@pierre/highlights/langs/sql";
import typescript from "@pierre/highlights/langs/typescript";
import yaml from "@pierre/highlights/langs/yaml";
import githubDark from "@pierre/highlights/themes/github-dark";
import githubLight from "@pierre/highlights/themes/github-light";

// Loaded only through `import()` from the code block, so none of this (the
// lexers' WebAssembly ships as base64 inside these modules) is in the
// panel's first load. These grammars already accept the names models
// write (`ts`, `tsx`, `js`, `jsx`, `sh`, `bash`, `zsh`, `shell`, `console`,
// `jsonc`, `py`, `yml`, `md` and the full names), so no alias map is needed.

type HighlightedToken = {
  content: string;
  /** `--hls-light` and `--hls-dark`: the token's colour in each theme. */
  style: Record<string, string> | undefined;
};

export type HighlightCode = (
  code: string,
  language: string,
) => HighlightedToken[][] | null;

/**
 * Resolves to `highlightCode`: one token array per line of `code`, or `null`
 * for a language not loaded here, which then draws as plain text. The
 * language comes lowercased from the code block.
 */
export const createCodeHighlighter = async (): Promise<HighlightCode> => {
  const highlighter = await createHighlighter({
    langs: [
      typescript,
      shellscript,
      json,
      python,
      yaml,
      sql,
      html,
      css,
      diff,
      markdown,
    ],
    themes: [githubLight, githubDark],
  });
  const loadedLanguages = new Set(highlighter.getLoadedLanguages());

  return (code, language) => {
    if (!loadedLanguages.has(language)) {
      return null;
    }
    const { tokens } = highlighter.codeToTokens(code, {
      lang: language,
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
    });
    // A trailing newline yields a final empty line that `pre` doesn't draw.
    if (code.endsWith("\n") && tokens.at(-1)?.length === 0) {
      tokens.pop();
    }
    return tokens.map((line) =>
      line.map((token) => ({
        content: token.content,
        style: token.htmlStyle,
      })),
    );
  };
};
