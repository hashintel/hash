import {
  type AutomergeUrl,
  type BinaryDocumentId,
  parseAutomergeUrl,
  stringifyAutomergeUrl,
} from "@automerge/automerge-repo/slim";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The address of a net's Automerge document. A net's id is a UUID, 16 bytes,
 * and a document's id is 32 bytes: the net's id and 16 zero bytes after it.
 * The repo gives every new document an id of that form.
 */
export const documentUrlOf = (netId: string): AutomergeUrl => {
  if (!uuid.test(netId)) {
    throw new Error(`A net's id is a UUID, and "${netId}" is not one`);
  }
  return stringifyAutomergeUrl(
    Uint8Array.from(netId.replaceAll("-", "").match(/../g) ?? [], (byte) =>
      Number.parseInt(byte, 16),
    ) as BinaryDocumentId,
  );
};

/** The id of the net whose document is at `url`. */
export const netIdOf = (url: AutomergeUrl): string => {
  const bytes = parseAutomergeUrl(url).binaryDocumentId;
  if (bytes.subarray(16).some((byte) => byte !== 0)) {
    throw new Error(`The document at ${url} is not a net's: its id is no UUID`);
  }
  const hex = Array.from(bytes.subarray(0, 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
};
