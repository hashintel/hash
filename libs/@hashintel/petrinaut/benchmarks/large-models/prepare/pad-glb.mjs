// Writes a copy of a binary glTF padded with unused bytes to about a given
// size, in MiB:
//
//   node prepare/pad-glb.mjs <in.glb> <out.glb> <mebibytes>
//
// The copy holds the same meshes and textures, so parsing and drawing cost
// what the original costs. What changes is the size of the file alone, which
// shows where fetching and reading a file of that size stops working.
import { closeSync, openSync, readFileSync, writeSync } from "node:fs";

const [input, output, mebibytes] = process.argv.slice(2);
const source = readFileSync(input);
const target = Number(mebibytes) * 1024 * 1024;

const headerBytes = 12;
const chunkHeaderBytes = 8;
const jsonLength = source.readUInt32LE(headerBytes);
const json = JSON.parse(
  source.toString(
    "utf8",
    headerBytes + chunkHeaderBytes,
    headerBytes + chunkHeaderBytes + jsonLength,
  ),
);
const binaryStart =
  headerBytes + chunkHeaderBytes + jsonLength + chunkHeaderBytes;
const binary = source.subarray(
  binaryStart,
  binaryStart + source.readUInt32LE(binaryStart - chunkHeaderBytes),
);

// A chunk is a multiple of four bytes long: the JSON is padded with spaces.
const encode = (binaryLength) => {
  json.buffers[0].byteLength = binaryLength;
  const text = Buffer.from(JSON.stringify(json), "utf8");
  return Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, " ")]);
};
const fixed = headerBytes + 2 * chunkHeaderBytes;
let jsonChunk = encode(binary.length);
const binaryLength = Math.floor((target - fixed - jsonChunk.length) / 4) * 4;
if (binaryLength < binary.length) {
  throw new Error(`${input} is already larger than ${mebibytes} MiB.`);
}
jsonChunk = encode(binaryLength);
const total = fixed + jsonChunk.length + binaryLength;
if (total > 0xff_ff_ff_ff) {
  throw new Error(
    "A binary glTF states its length in 32 bits: it cannot exceed 4 GiB.",
  );
}

const header = Buffer.alloc(fixed);
header.writeUInt32LE(0x46_54_6c_67, 0);
header.writeUInt32LE(2, 4);
header.writeUInt32LE(total, 8);
header.writeUInt32LE(jsonChunk.length, 12);
header.writeUInt32LE(0x4e_4f_53_4a, 16);
const binaryHeader = Buffer.alloc(chunkHeaderBytes);
binaryHeader.writeUInt32LE(binaryLength, 0);
binaryHeader.writeUInt32LE(0x00_4e_49_42, 4);

const file = openSync(output, "w");
writeSync(file, header.subarray(0, headerBytes + chunkHeaderBytes));
writeSync(file, jsonChunk);
writeSync(file, binaryHeader);
writeSync(file, binary);
const zeros = Buffer.alloc(64 * 1024 * 1024);
for (let left = binaryLength - binary.length; left > 0; left -= zeros.length) {
  writeSync(file, zeros.subarray(0, Math.min(left, zeros.length)));
}
closeSync(file);
console.log(`${output}: ${total} bytes`);
