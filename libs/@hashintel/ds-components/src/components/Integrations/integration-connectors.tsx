import { type RefObject, useLayoutEffect, useRef } from "react";

import {
  anchorY,
  arrowheadPoints,
  connectorPath,
} from "./integration-connectors-util";
import { styles } from "./integration-connectors.recipe";

export type IntegrationConnection = {
  /** The name of the source model that the line starts at. */
  modelName: string;
  /** The ID of the result that the line ends at. */
  resultId: string;
};

export type IntegrationConnectorsProps = {
  /** The scrolling column of source models, each marked with `data-connector-source`. */
  sourcesRef: RefObject<HTMLElement | null>;
  /** The scrolling column of results, each marked with `data-connector-result`. */
  resultsRef: RefObject<HTMLElement | null>;
  /** The lines to draw. One to a box that is not shown is left out. */
  connections: IntegrationConnection[];
  /** The lines to draw a little darker, with the dots and arrowheads at their ends. */
  highlighted?: IntegrationConnection[];
};

const portRadius = 3.5;
const headSize = { length: 7, width: 7 };
// The middle of a title, below the top of its box. A box can be much taller
// than its title, so a line meets it there.
const titleOffset = 21;
// The least distance kept between a line and the end of the side it meets.
const sideInset = 12;

// Where a line meets each marked box of a column, keyed by the box's mark.
const measureAnchors = ({
  column,
  attribute,
  side,
  origin,
}: {
  column: HTMLElement;
  attribute: string;
  side: "left" | "right";
  origin: DOMRect;
}) => {
  const view = column.getBoundingClientRect();

  return new Map(
    [...column.querySelectorAll(`[${attribute}]`)].map((element) => {
      const box = element.getBoundingClientRect();
      return [
        element.getAttribute(attribute),
        {
          x: box[side] - origin.left,
          y:
            anchorY({ box, view, offset: titleOffset, inset: sideInset }) -
            origin.top,
        },
      ];
    }),
  );
};

/**
 * Draws a line from each source model to each result it feeds, from a dot on
 * the model to an arrowhead on the result. It covers the element that holds
 * the two columns, which must be positioned. The columns scroll separately, so the lines are
 * placed again whenever either scrolls or anything in them changes size.
 */
export const IntegrationConnectors = ({
  sourcesRef,
  resultsRef,
  connections,
  highlighted = [],
}: IntegrationConnectorsProps) => {
  const classes = styles();
  const svgRef = useRef<SVGSVGElement>(null);

  const isHighlighted = ({ modelName, resultId }: IntegrationConnection) =>
    highlighted.some(
      (connection) =>
        connection.modelName === modelName && connection.resultId === resultId,
    );
  // Highlighted lines are drawn last, over any line that runs along them.
  const lines = [
    ...connections.filter((connection) => !isHighlighted(connection)),
    ...connections.filter(isHighlighted),
  ];
  const modelNames = [
    ...new Set(connections.map(({ modelName }) => modelName)),
  ];
  const resultIds = [...new Set(connections.map(({ resultId }) => resultId))];
  const mark = (isMarked: boolean) => (isMarked ? "" : undefined);

  // Sets the lines' positions on the elements directly, as rendering on each
  // scroll event would leave the lines a frame behind the boxes. Runs after
  // every render, as a render can add, remove or move the boxes.
  useLayoutEffect(() => {
    const sources = sourcesRef.current;
    const results = resultsRef.current;
    const svg = svgRef.current;

    if (!sources || !results || !svg) {
      return;
    }

    const place = () => {
      const origin = svg.getBoundingClientRect();
      const sourceAnchors = measureAnchors({
        column: sources,
        attribute: "data-connector-source",
        side: "right",
        origin,
      });
      const resultAnchors = measureAnchors({
        column: results,
        attribute: "data-connector-result",
        side: "left",
        origin,
      });

      for (const line of svg.querySelectorAll("path")) {
        const start = sourceAnchors.get(line.getAttribute("data-source"));
        const end = resultAnchors.get(line.getAttribute("data-result"));

        // A line runs from the outer edge of its port to the base of the
        // arrowhead.
        line.setAttribute(
          "d",
          start && end
            ? connectorPath(
                { x: start.x + portRadius, y: start.y },
                { x: end.x - headSize.length, y: end.y },
              )
            : "",
        );
      }

      for (const port of svg.querySelectorAll("circle")) {
        const anchor = sourceAnchors.get(port.getAttribute("data-source"));

        port.setAttribute("cx", String(anchor?.x ?? 0));
        port.setAttribute("cy", String(anchor?.y ?? 0));
        port.setAttribute("r", String(anchor ? portRadius : 0));
      }

      // The lines into a result share one arrowhead, which touches its box.
      for (const head of svg.querySelectorAll("polygon")) {
        const tip = resultAnchors.get(head.getAttribute("data-result"));

        head.setAttribute("points", tip ? arrowheadPoints(tip, headSize) : "");
      }
    };

    place();

    sources.addEventListener("scroll", place, { passive: true });
    results.addEventListener("scroll", place, { passive: true });

    // Boxes move when the columns, or the lists inside them, change size.
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(place);

    for (const element of [svg, ...sources.children, ...results.children]) {
      observer?.observe(element);
    }

    return () => {
      sources.removeEventListener("scroll", place);
      results.removeEventListener("scroll", place);
      observer?.disconnect();
    };
  });

  return (
    <svg ref={svgRef} className={classes.root} aria-hidden="true">
      {lines.map((connection) => (
        <path
          key={`${connection.modelName} ${connection.resultId}`}
          className={classes.line}
          data-source={connection.modelName}
          data-result={connection.resultId}
          data-highlighted={mark(isHighlighted(connection))}
        />
      ))}
      {modelNames.map((modelName) => (
        <circle
          key={modelName}
          className={classes.port}
          data-source={modelName}
          data-highlighted={mark(
            highlighted.some(
              (connection) => connection.modelName === modelName,
            ),
          )}
        />
      ))}
      {resultIds.map((resultId) => (
        <polygon
          key={resultId}
          className={classes.head}
          data-result={resultId}
          data-highlighted={mark(
            highlighted.some((connection) => connection.resultId === resultId),
          )}
        />
      ))}
    </svg>
  );
};

// Stable name for the docs Stage code serializer under minification
IntegrationConnectors.displayName = "IntegrationConnectors";
