/**
 * The side dial: a node, and an arc to a point the reader moves around it.
 * The ring shows from where the arc takes each side of the node.
 */

import { useId, useState } from "react";

import {
  arcRoutingSettingRanges,
  defaultArcRoutingSettings,
} from "@hashintel/petrinaut-core";

import { type FigureNode, outlineOf, routeNet } from "./shared/figure-net";
import { NetView } from "./shared/net-view";
import { RoutingSlider } from "./shared/routing-slider";
import {
  degreesOf,
  ringPath,
  sideRanges,
  sides,
  sideTaken,
} from "./side-dial/side-ranges";

const width = 720;
const height = 380;
const center = { x: width / 2, y: height / 2 };
const ring = { inner: 152, outer: 162 };

const nodeKinds = [
  { kind: "transition", label: "A transition" },
  { kind: "place", label: "A place" },
] as const;

const asShare = (value: number): string => `${Math.round(value * 100)}%`;

export const SideDial = () => {
  const [kind, setKind] = useState<"transition" | "place">("transition");
  const [arrives, setArrives] = useState(true);
  const [sidePreference, setSidePreference] = useState(
    defaultArcRoutingSettings.sidePreference,
  );
  const [other, setOther] = useState({ x: 190, y: 70 });
  const id = useId();

  const settings = { ...defaultArcRoutingSettings, sidePreference };
  const nodes: FigureNode[] = [
    {
      id: "node",
      kind,
      label: kind === "place" ? "Place" : "Transition",
      position: center,
      movable: false,
    },
    {
      id: "other",
      kind: "point",
      label: "The other end of the arc",
      position: other,
      movable: true,
    },
  ];
  const arcs = routeNet(
    nodes,
    [
      arrives
        ? { id: "arc", from: "other", to: "node" }
        : { id: "arc", from: "node", to: "other" },
    ],
    settings,
  );
  const outline = outlineOf(kind, center);
  const ranges = sideRanges(outline, arrives, settings);
  const taken = sideTaken(outline, other, arrives, settings);

  return (
    // `not-content` keeps the site's prose spacing off the rows in here.
    <div className="pnd-routing not-content">
      <NetView
        label="A node, and an arc between it and a point that moves around it"
        width={width}
        height={height}
        nodes={nodes}
        arcs={arcs}
        onMove={(_, position) => setOther(position)}
        under={ranges.map((range) => (
          <path
            key={range.from}
            className={`pnd-net-side pnd-side-${range.side}`}
            d={ringPath(center, ring.inner, ring.outer, range)}
          />
        ))}
      />
      <ul
        className="pnd-routing-key"
        aria-label="How much of the turn around the node each side takes"
      >
        {sides.map((side) => (
          <li
            key={side}
            className={`pnd-side-${side}`}
            data-taken={side === taken || undefined}
          >
            <i />
            {side} {Math.round(degreesOf(ranges, side))}°
          </li>
        ))}
      </ul>
      <div className="pnd-routing-options" role="radiogroup" aria-label="Node">
        {nodeKinds.map((option) => (
          <label key={option.kind}>
            <input
              type="radio"
              name={`${id}-kind`}
              checked={kind === option.kind}
              onChange={() => setKind(option.kind)}
            />
            {option.label}
          </label>
        ))}
      </div>
      <div
        className="pnd-routing-options"
        role="radiogroup"
        aria-label="Direction of the arc"
      >
        <label>
          <input
            type="radio"
            name={`${id}-direction`}
            checked={arrives}
            onChange={() => setArrives(true)}
          />
          The arc arrives at the node
        </label>
        <label>
          <input
            type="radio"
            name={`${id}-direction`}
            checked={!arrives}
            onChange={() => setArrives(false)}
          />
          The arc leaves the node
        </label>
      </div>
      <div className="pnd-routing-sliders">
        <RoutingSlider
          label="Side preference"
          {...arcRoutingSettingRanges.sidePreference}
          value={sidePreference}
          format={asShare}
          onChange={setSidePreference}
        />
      </div>
    </div>
  );
};
