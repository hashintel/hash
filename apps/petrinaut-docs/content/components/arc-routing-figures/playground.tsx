/**
 * The playground: a net whose nodes the reader moves, with a slider for each
 * routing value and marks for what routing decided at each end.
 */

import { useState } from "react";

import {
  type ArcRoutingSettings,
  arcRoutingSettingRanges,
  defaultArcRoutingSettings,
} from "@hashintel/petrinaut-core";

import { EndMarks } from "./playground/end-marks";
import { type FigureArc, type FigureNode, routeNet } from "./shared/figure-net";
import { NetView } from "./shared/net-view";
import { RoutingSlider } from "./shared/routing-slider";

const width = 900;
const height = 480;

const place = (id: string, x: number, y: number): FigureNode => ({
  id,
  kind: "place",
  label: id.toUpperCase(),
  position: { x, y },
  movable: true,
});

/** Three places into a transition, two out of it, and one both ways. */
const initialNodes: FigureNode[] = [
  {
    id: "t",
    kind: "transition",
    label: "Transition",
    position: { x: 450, y: 270 },
    movable: true,
  },
  place("a", 120, 110),
  place("b", 100, 270),
  place("c", 150, 410),
  place("d", 780, 150),
  place("e", 760, 390),
  place("f", 450, 70),
];

const arcs: FigureArc[] = [
  { id: "a-t", from: "a", to: "t" },
  { id: "b-t", from: "b", to: "t" },
  { id: "c-t", from: "c", to: "t" },
  { id: "t-d", from: "t", to: "d" },
  { id: "t-e", from: "t", to: "e" },
  { id: "t-f", from: "t", to: "f" },
  { id: "f-t", from: "f", to: "t" },
];

const asShare = (value: number): string => `${Math.round(value * 100)}%`;

const sliders: {
  key: keyof ArcRoutingSettings;
  label: string;
  format: (value: number) => string;
}[] = [
  { key: "spacing", label: "Spacing", format: String },
  { key: "sidePreference", label: "Side preference", format: asShare },
  { key: "lean", label: "Lean", format: asShare },
  { key: "fan", label: "Fan", format: asShare },
  { key: "maxTurn", label: "Maximum turn", format: (value) => `${value}°` },
  { key: "stagger", label: "Stagger", format: (value) => value.toFixed(1) },
];

export const Playground = () => {
  const [nodes, setNodes] = useState(initialNodes);
  const [settings, setSettings] = useState(defaultArcRoutingSettings);
  const [showsEnds, setShowsEnds] = useState(true);
  const routed = routeNet(nodes, arcs, settings);

  return (
    // `not-content` keeps the site's prose spacing off the rows in here.
    <div className="pnd-routing not-content">
      <NetView
        label="A net of one transition and six places, whose nodes can be moved"
        width={width}
        height={height}
        nodes={nodes}
        arcs={routed}
        onMove={(id, position) =>
          setNodes(
            nodes.map((node) =>
              node.id === id ? { ...node, position } : node,
            ),
          )
        }
        over={showsEnds ? <EndMarks arcs={routed} /> : null}
      />
      <div className="pnd-routing-sliders">
        {sliders.map(({ key, label, format }) => (
          <RoutingSlider
            key={key}
            label={label}
            {...arcRoutingSettingRanges[key]}
            value={settings[key]}
            format={format}
            onChange={(value) => setSettings({ ...settings, [key]: value })}
          />
        ))}
      </div>
      <div className="pnd-routing-options">
        <label>
          <input
            type="checkbox"
            checked={showsEnds}
            onChange={(event) => setShowsEnds(event.target.checked)}
          />
          Mark each end: its point, straight out of the outline (dashed), and
          the way it leaves
        </label>
        <button
          type="button"
          onClick={() => {
            setNodes(initialNodes);
            setSettings(defaultArcRoutingSettings);
          }}
        >
          Reset
        </button>
      </div>
    </div>
  );
};
