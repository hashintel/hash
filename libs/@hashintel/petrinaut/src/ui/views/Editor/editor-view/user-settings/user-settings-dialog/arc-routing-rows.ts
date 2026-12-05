import type { ArcRoutingSettings } from "@hashintel/petrinaut-core";

const asShare = (value: number): string => `${Math.round(value * 100)}%`;

/**
 * The arc routing values as the Labs section lists them: what each is called
 * there, what it does to the arcs, and how its value reads.
 */
export const arcRoutingRows: readonly {
  key: keyof ArcRoutingSettings;
  label: string;
  description: string;
  format: (value: number) => string;
}[] = [
  {
    key: "spacing",
    label: "Spacing",
    description: "How far apart the arcs on one side of a node sit.",
    format: (value) => `${value} px`,
  },
  {
    key: "sidePreference",
    label: "Side preference",
    description:
      "How strongly arcs arrive on the left of a node and leave on its right.",
    format: asShare,
  },
  {
    key: "lean",
    label: "Lean",
    description: "How far an arc turns towards the node at its other end.",
    format: asShare,
  },
  {
    key: "fan",
    label: "Fan",
    description: "How far the arcs on one side spread out from its middle.",
    format: asShare,
  },
  {
    key: "maxTurn",
    label: "Maximum turn",
    description: "The most an arc turns away from straight out of its node.",
    format: (value) => `${value}°`,
  },
  {
    key: "stagger",
    label: "Stagger",
    description:
      "How far apart arcs that head the same way bend, so they do not touch.",
    format: (value) => `${value.toFixed(1)}×`,
  },
];
