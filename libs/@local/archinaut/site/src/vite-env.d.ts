/*
 * What every deck needs is referenced here. A slides folder's project
 * includes this file from anywhere on the disk, and `slides new` never
 * rewrites one. A reference is resolved from this file's folder; an entry
 * of `types` in a tsconfig is looked up from the folder of the project
 * being built.
 */
/// <reference types="vite/client" />
/// <reference types="node" />
// oxlint-disable-next-line typescript/triple-slash-reference -- an import would make this file a module, and its ambient module declaration would no longer apply
/// <reference path="./css-custom-properties.d.ts" />

declare module "@fontsource-variable/*";
