/** One line per tool call, in the reader's words, for the steps an answer took. */

const field = (input: unknown, name: string): string | null => {
  if (typeof input !== "object" || input === null) {
    return null;
  }
  const value = (input as Record<string, unknown>)[name];
  return typeof value === "string" ? value : null;
};

const countOf = (output: unknown): number | null =>
  Array.isArray(output) ? output.length : null;

export const describeToolCall = (
  name: string,
  input: unknown,
  output: unknown,
): string => {
  switch (name) {
    case "search_docs": {
      const found = countOf(output);
      const query = field(input, "query") ?? "";
      return found === null
        ? `Searching for “${query}”`
        : `Searched for “${query}”: ${found} ${found === 1 ? "section" : "sections"}`;
    }
    case "read_page": {
      const slug = field(input, "slug") ?? "a page";
      const heading = field(input, "heading");
      return `Read ${heading === null ? slug : `${slug}#${heading}`}`;
    }
    case "read_model":
      return "Read the architecture model";
    case "render_view":
      return "Drew a view";
    case "read_source":
      return `Read ${field(input, "path") ?? "a source file"}`;
    case "propose_edit":
      return `Proposed an edit to ${field(input, "path") ?? "a file"}`;
    default:
      return `Ran ${name}`;
  }
};
