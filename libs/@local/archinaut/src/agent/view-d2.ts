/**
 * A view graph as D2, in the generated diagrams' own idiom: the same
 * palette classes, flattened keys, tooltips with the summary, links to the
 * pages. The dev server renders it with the d2 it already has.
 */

import { classFor, layerPalette } from "../bundle/shared/palette";

import type { ViewEdge, ViewGraph, ViewNode } from "./view-spec";

const quote = (text: string): string => JSON.stringify(text);

const key = (id: string): string =>
  id.replace(/^(iface|external):/u, "$1_").replace(/[.-]/gu, "_");

const classes = [
  "classes: {",
  ...Object.entries(layerPalette).map(
    ([name, { fill, stroke }]) =>
      `  ${name}: {style.fill: "${fill}"; style.stroke: "${stroke}"}`,
  ),
  `  focus: {style.stroke-width: 3; style.bold: true}`,
  `  party: {style.stroke-width: 2}`,
  `  iface: {shape: hexagon; style.fill: "#fff7d6"; style.stroke: "#8a6d1f"}`,
  `  external: {shape: cloud; style.fill: "#f4f4f4"; style.stroke: "#777777"}`,
  `  elided: {style.stroke-dash: 3; style.font-color: "#666666"}`,
  `  declared: {style.stroke-dash: 4}`,
  `  spoke: {style.stroke-dash: 2; style.stroke: "#8a6d1f"}`,
  `  violation: {style.stroke: "#b83636"; style.stroke-width: 3; style.bold: true}`,
  "}",
].join("\n");

const classList = (node: ViewNode): string => {
  const list: string[] = [];
  if (node.emphasis === "elided") {
    list.push("elided");
  } else if (node.kind === "interface") {
    list.push("iface");
  } else if (node.kind === "external") {
    list.push("external");
  } else {
    list.push(classFor(node.id));
  }
  if (node.emphasis === "focus" || node.emphasis === "party") {
    list.push(node.emphasis);
  }
  return `[${list.join("; ")}]`;
};

/** A link the site's content-link handler follows in place; `/` keeps d2 from reading it as a board name. */
const linkOf = (node: ViewNode): string =>
  node.pageSlug === null ? "" : `; link: ${quote(`/${node.pageSlug}`)}`;

const nodeLine = (node: ViewNode): string =>
  `${key(node.id)}: {class: ${classList(node)}; label: ${quote(node.label)}; tooltip: ${quote(`${node.id}\n${node.summary}`)}${linkOf(node)}}`;

const edgeLine = (edge: ViewEdge): string => {
  const label = edge.label === null ? "" : ` ${quote(edge.label)}`;
  const tooltip =
    edge.kind === "imports" || edge.kind === "violation"
      ? `${edge.weight} file-level ${edge.weight === 1 ? "dependency" : "dependencies"}`
      : edge.kind === "declared"
        ? "declared with @talksTo"
        : "participates";
  const cls = edge.kind === "imports" ? "" : `class: ${edge.kind}; `;
  return `${key(edge.from)} -> ${key(edge.to)}:${label} {${cls}tooltip: ${quote(tooltip)}}`;
};

export const viewToD2 = (graph: ViewGraph): string =>
  [
    `# ${graph.title}`,
    "direction: right",
    "",
    ...graph.nodes.map(nodeLine),
    "",
    ...graph.edges.map(edgeLine),
    "",
    classes,
    "",
  ].join("\n");
