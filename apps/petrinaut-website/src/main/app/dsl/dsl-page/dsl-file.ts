import { dslExamples, dslFileExtension } from "@hashintel/petrinaut-core/dsl";

/** Where the page keeps the text between visits. */
export const dslDraftStorageKey = "petrinaut:dsl";

/** The stored text, `null` when there is none or the browser refuses to read. */
export const loadDslDraft = (): string | null => {
  try {
    return localStorage.getItem(dslDraftStorageKey);
  } catch {
    return null;
  }
};

/** Writes the text; `false` when the browser refuses. */
export const saveDslDraft = (text: string): boolean => {
  try {
    localStorage.setItem(dslDraftStorageKey, text);
    return true;
  } catch {
    return false;
  }
};

/** What a first visit opens on: the first of the DSL's own examples. */
export const defaultDslText = (): string => dslExamples[0]?.text ?? "";

/** The name a text is saved under: its title in lower case, with the DSL's extension. */
export const dslFileNameOf = (title: string | null): string => {
  const slug = (title ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  return `${slug === "" ? "net" : slug}${dslFileExtension}`;
};

/** The largest file the page reads. A net written by hand is far below it. */
export const maxDslFileBytes = 1_000_000;

export type DslFileRead =
  | { ok: true; text: string }
  | { ok: false; reason: string };

/** The text of a file the visitor picked. */
export const readDslFile = async (
  file: Pick<File, "name" | "size" | "text">,
): Promise<DslFileRead> => {
  if (file.size > maxDslFileBytes) {
    return { ok: false, reason: `${file.name} is larger than 1 MB.` };
  }
  try {
    return { ok: true, text: await file.text() };
  } catch {
    return { ok: false, reason: `${file.name} could not be read.` };
  }
};

/** Hands the text to the browser as a download. */
export const downloadDslFile = (text: string, title: string | null): void => {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/plain;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = dslFileNameOf(title);
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};
