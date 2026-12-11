const commentPattern = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

/** Code with its comments blanked out. */
export const withoutComments = (code: string): string =>
  code.replace(commentPattern, " ");

/**
 * The names code reads from an object in its scope (`parameters` or
 * `scenario`): `object.name`, `object?.name`, `object["name"]`, and names
 * destructured from it (`const { a, b: c } = object`). Code that passes the
 * object on whole, or reads it through another variable, is not followed.
 */
export const namesReadFrom = ({
  code,
  object,
}: {
  readonly code: string;
  readonly object: "parameters" | "scenario";
}): Set<string> => {
  const bare = withoutComments(code);
  const member = new RegExp(
    String.raw`(?<![\w.$])${object}\s*\??\.\s*([A-Za-z_$][\w$]*)`,
    "g",
  );
  const bracket = new RegExp(
    String.raw`(?<![\w.$])${object}\s*(?:\?\.)?\[\s*(["'\x60])([^"'\x60]+)\1\s*\]`,
    "g",
  );
  const destructured = new RegExp(
    String.raw`\{([^{}]*)\}\s*=\s*${object}(?![\w$])`,
    "g",
  );
  return new Set([
    ...[...bare.matchAll(member)].flatMap(([, read]) =>
      read === undefined ? [] : [read],
    ),
    ...[...bare.matchAll(bracket)].flatMap(([, , read]) =>
      read === undefined ? [] : [read],
    ),
    ...[...bare.matchAll(destructured)].flatMap(([, keys = ""]) =>
      keys
        .split(",")
        .map((key) => key.split(/[:=]/)[0]?.trim() ?? "")
        .filter((key) => /^[A-Za-z_$][\w$]*$/.test(key)),
    ),
  ]);
};

/** Whether code refers to the simulation state in its scope (`state`). */
export const readsState = (code: string): boolean =>
  /(?<![\w.$])state(?![\w$])/.test(withoutComments(code));
