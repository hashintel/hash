import ts from "@typescript/typescript6";
// `react-types` is a Vite alias for `@types/react`'s directory (see
// `vite.config.ts`): TypeScript refuses specifiers that start with `@types/`.
import reactGlobalDts from "react-types/global.d.ts?raw";
import reactIndexDts from "react-types/index.d.ts?raw";

import { SCENE_ELEMENT_ATTRIBUTES } from "../../view-hir/scene-elements";
import {
  VIEW_ELEMENT_ATTRIBUTES,
  VIEW_ELEMENT_TAGS,
  VIEW_STYLE_PROPERTIES,
} from "../../view-hir/view-elements";
import {
  TYPESCRIPT_LIB_NAMES,
  TYPESCRIPT_LIBS,
  type LanguageServiceHostConfig,
} from "./create-language-service-host";
import { VISUALIZER_JSX_PACKAGE } from "./file-paths";
import { generateVisualizerVirtualFiles } from "./generate-virtual-files";
import { VirtualFileLanguageServer } from "./virtual-file-language-server";

import type { PetrinautExtensionSettings } from "../../extensions/extensions";
import type { SDCPN } from "../../types/sdcpn";
import type { SceneAttributeKind } from "../../view-hir/scene-elements";

const JSX_PACKAGE_DIRECTORY = `/node_modules/${VISUALIZER_JSX_PACKAGE}`;

/**
 * React's `index.d.ts` also declares `React` as a UMD global (`export as
 * namespace React`). Without that line `React.useState` is an unknown name
 * (TS2304) rather than a UMD global referenced from a module (TS2686), so no
 * spelling of a hook resolves in a visualizer.
 */
const reactIndexWithoutGlobal = reactIndexDts.replace(
  /^export as namespace React;$/m,
  "",
);

/** The TypeScript type of each kind of scene attribute. */
const SCENE_ATTRIBUTE_TYPES: Record<SceneAttributeKind, string> = {
  vector: "SceneVector",
  size: "number | SceneVector",
  number: "number",
  color: "string",
  model: "string",
};

/** Complete drawing styles; the index signature also accepts legacy layout styles. */
const CSSTYPE_STUB = [
  `export interface Properties<TLength = string | 0, TTime = string> {`,
  ...[...VIEW_STYLE_PROPERTIES].map(
    (property) => `  ${property}?: TLength | TTime;`,
  ),
  `  [property: string]: TLength | TTime | undefined;`,
  `}`,
].join("\n");

const jsxRuntimeTypes = [
  `import type * as React from "./index";`,
  `type AllowedAttribute = ${[...VIEW_ELEMENT_ATTRIBUTES, "key", "children"].map((attribute) => JSON.stringify(attribute)).join(" | ")};`,
  `type DrawingProps<Tag extends keyof React.JSX.IntrinsicElements> = Pick<React.JSX.IntrinsicElements[Tag], Extract<keyof React.JSX.IntrinsicElements[Tag], AllowedAttribute>>;`,
  `export type VisualizerSvgProps = { backgroundColor?: string; origin?: "top-left" | "center"; navigation?: "none" | "pan-zoom"; viewBox?: string; children?: React.ReactNode };`,
  `/** Three numbers: a position, or a rotation in radians about each axis. */`,
  `type SceneVector = readonly number[];`,
  `export type VisualizerSceneProps = { backgroundColor?: string; navigation?: "none" | "orbit"; projection?: "perspective" | "orthographic"; camera?: SceneVector; target?: SceneVector; models?: Record<string, string>; children?: React.ReactNode };`,
  `type SceneAttributeValues = { ${Object.entries(SCENE_ATTRIBUTE_TYPES)
    .map(([kind, type]) => `${kind}: ${type}`)
    .join("; ")} };`,
  `export namespace JSX {`,
  `  interface ElementChildrenAttribute { children: {}; }`,
  `  type Element = React.ReactElement;`,
  `  interface IntrinsicElements {`,
  ...Object.entries(SCENE_ELEMENT_ATTRIBUTES).map(
    ([tag, attributes]) =>
      // A key takes a token's UUID, a `bigint`, as React's own `Key` does.
      `    ${tag}: { key?: string | number | bigint; ${Object.entries(
        attributes,
      )
        .map(([name, kind]) => `${name}?: SceneAttributeValues["${kind}"]`)
        .join(
          "; ",
        )}${tag === "group" || tag === "label" ? "; children?: React.ReactNode" : ""} };`,
  ),
  ...[...VIEW_ELEMENT_TAGS].map((tag) =>
    [
      ...(tag === "svg"
        ? [
            "    /** @deprecated Use Visualizer.Svg for a window-sized viewport. Move style.backgroundColor to backgroundColor; remove root style, width and height. */",
          ]
        : []),
      `    ${tag}: DrawingProps<"${tag}">;`,
    ].join("\n"),
  ),
  `  }`,
  `}`,
].join("\n");

const packageJson = (name: string): string =>
  JSON.stringify({ name, version: "0.0.0", types: "index.d.ts" });

/**
 * The visualizer language service: JavaScript with JSX, checked against
 * React's element and attribute types, served under a package that is not
 * `react`, with no DOM lib. React's `global.d.ts` declares the element
 * interfaces the attribute types reference as empty interfaces, so `window`,
 * `document`, `fetch` and `setTimeout` stay unknown names.
 */
export const VISUALIZER_LANGUAGE_SERVICE_HOST: LanguageServiceHostConfig = {
  compilerOptions: {
    target: ts.ScriptTarget.ES2015,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    jsx: ts.JsxEmit.ReactJSX,
    jsxImportSource: VISUALIZER_JSX_PACKAGE,
    // Visualizer code is JavaScript with JSX: types are inferred, and a
    // type annotation is reported where it is written (TS8010 and kin).
    allowJs: true,
    checkJs: true,
    lib: [...TYPESCRIPT_LIB_NAMES],
    typeRoots: [],
    types: [],
  },
  bundledFiles: {
    ...TYPESCRIPT_LIBS,
    [`${JSX_PACKAGE_DIRECTORY}/package.json`]: packageJson(
      VISUALIZER_JSX_PACKAGE,
    ),
    [`${JSX_PACKAGE_DIRECTORY}/index.d.ts`]: reactIndexWithoutGlobal,
    [`${JSX_PACKAGE_DIRECTORY}/global.d.ts`]: reactGlobalDts,
    [`${JSX_PACKAGE_DIRECTORY}/jsx-runtime.d.ts`]: jsxRuntimeTypes,
    "/node_modules/csstype/package.json": packageJson("csstype"),
    "/node_modules/csstype/index.d.ts": CSSTYPE_STUB,
  },
};

/**
 * Persistent TypeScript language server for place visualizer code: one JSX
 * file per place that has a visualizer, typed over the same parameters and
 * colour types as the SDCPN service. A program of its own, so an edit to a
 * visualizer never re-checks the net's transitions, nor the other way round.
 */
export class VisualizerLanguageServer extends VirtualFileLanguageServer {
  constructor() {
    super(VISUALIZER_LANGUAGE_SERVICE_HOST);
  }

  override getDeprecationDiagnostics(fileName: string): ts.Diagnostic[] {
    const diagnostics = super.getDeprecationDiagnostics(fileName);
    const source = this.service.getProgram()?.getSourceFile(fileName);
    if (!source) return diagnostics;
    const prefixLength = this.controller.getFile(fileName)?.prefix?.length ?? 0;

    // TypeScript exposes intrinsic JSX @deprecated tags in hovers but omits their diagnostics.
    const visit = (node: ts.Node): void => {
      if (
        (ts.isJsxOpeningElement(node) ||
          ts.isJsxSelfClosingElement(node) ||
          ts.isJsxClosingElement(node)) &&
        node.tagName.getText(source) === "svg"
      ) {
        const start = node.tagName.getStart(source) - prefixLength;
        const info = this.getQuickInfoAtPosition(fileName, start);
        const deprecated = info?.tags?.find((tag) => tag.name === "deprecated");
        if (deprecated)
          diagnostics.push({
            file: source,
            start,
            length: node.tagName.getWidth(source),
            category: ts.DiagnosticCategory.Suggestion,
            code: 6385,
            messageText: "'svg' is deprecated.",
            reportsDeprecated: true,
          });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    return diagnostics;
  }

  /**
   * Sync virtual files to match the given SDCPN model: the shared type
   * definitions and a defs/code pair for every place with a visualizer.
   */
  syncFiles(sdcpn: SDCPN, extensions?: PetrinautExtensionSettings): void {
    this.reconcileFiles(
      generateVisualizerVirtualFiles(sdcpn, extensions),
      () => true,
    );
  }
}
