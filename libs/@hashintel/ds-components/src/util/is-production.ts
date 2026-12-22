/** `process` is undefined under some bundlers, which counts as not production. */
export const isProduction =
  typeof process !== "undefined" &&
  // eslint-disable-next-line dot-notation -- bracket required by noPropertyAccessFromIndexSignature
  process.env["NODE_ENV"] === "production";
