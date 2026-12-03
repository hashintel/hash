import { placeUsesDifferentialEquation } from "../document/place-dynamics";
import { probabilisticSatellitesSDCPN } from "./satellites-launcher";

import type { SDCPN } from "../types/sdcpn";

const SATELLITE_COLOR_ID = "Satellite";
const ORBIT_EQUATION_ID = "SatelliteOrbitDynamics";
const ATTRACTION_EQUATION_ID = "MutualAttraction";
const ATTRACTION_CONSTANT_ID = "attraction_constant";

/**
 * A pairwise attraction: every two satellites pull each other with a force
 * falling off with the square of their distance. The equation couples two
 * tokens, so the simulator applies it to every pair in the place and adds
 * both contributions, which keeps the interaction symmetric.
 */
const attractionDynamicsCode = `// Mutual attraction between every two satellites.
const k = parameters.attraction_constant;
const [a, b] = tokens;

// The vector from a to b, softened so two satellites at the same point do
// not divide by zero.
const dx = b.x - a.x;
const dy = b.y - a.y;
const d3 = Math.pow(dx * dx + dy * dy + 1, 1.5);

// Acceleration of a toward b; b feels the opposite.
const ax = (k * dx) / d3;
const ay = (k * dy) / d3;

return [
  {
    direction:
      (-ax * Math.sin(a.direction) + ay * Math.cos(a.direction)) / a.velocity,
    velocity: ax * Math.cos(a.direction) + ay * Math.sin(a.direction),
  },
  {
    direction:
      (ax * Math.sin(b.direction) - ay * Math.cos(b.direction)) / b.velocity,
    velocity: -ax * Math.cos(b.direction) - ay * Math.sin(b.direction),
  },
];`;

const base = probabilisticSatellitesSDCPN.petriNetDefinition;

/**
 * The satellite launcher with composed dynamics: a two-token attraction
 * composed into the Space place after the one-token orbit equation pulls
 * every pair of satellites toward each other. Everything else, the
 * launches, collisions, crashes, visualizer, metrics and scenarios, is the
 * launcher's.
 *
 * See `docs/examples.md` (Satellites with Attraction).
 */
export const satellitesWithAttraction: {
  title: string;
  petriNetDefinition: SDCPN;
} = {
  title: "Satellites with Attraction",
  petriNetDefinition: {
    ...base,
    description:
      "The satellite launcher with composed dynamics: a one-token orbit equation and a two-token mutual attraction, summed for every satellite, so the constellation drifts as the satellites pull on each other.",
    differentialEquations: [
      ...base.differentialEquations,
      {
        id: ATTRACTION_EQUATION_ID,
        colorId: SATELLITE_COLOR_ID,
        arity: 2,
        code: attractionDynamicsCode,
      },
    ],
    parameters: [
      ...base.parameters,
      {
        id: ATTRACTION_CONSTANT_ID,
        name: "Attraction Constant",
        type: "real",
        defaultValue: "20000.0",
      },
    ],
    places: base.places.map((place) =>
      placeUsesDifferentialEquation(place, ORBIT_EQUATION_ID)
        ? {
            ...place,
            description:
              "Satellites in orbit. Gravity and the attraction between every pair of satellites both move them: the place composes the orbit equation with the mutual attraction.",
            dynamics: [
              ...(place.dynamics ?? []),
              { differentialEquationId: ATTRACTION_EQUATION_ID },
            ],
          }
        : place,
    ),
  },
};
