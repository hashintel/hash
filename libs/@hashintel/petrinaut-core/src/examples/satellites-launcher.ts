import { GRID_SIZE } from "../document/grid-size";

import type { SDCPN } from "../types/sdcpn";

/**
 * Orbital mechanics simulation: satellites are continuously launched into orbit
 * around a central body and may collide with each other or crash into the
 * planet, becoming debris.
 *
 * A gravitational ODE integrates each satellite's position and velocity every
 * step. "LaunchSatellite" is a stochastic source transition that samples a
 * launch angle once with `Distribution.Uniform` and uses `.map()` to derive a
 * coherent `(x, y)` position on the orbit, with a Gaussian initial velocity.
 * "Collision" (input arc weight 2) consumes two satellites and checks pairwise
 * distance; "Crash" checks distance from the planet surface. A custom SVG
 * visualizer renders the planet, satellites, and velocity vectors. The
 * `moon_orbit` and `earth_orbit` scenarios preset gravity, planet radius, and
 * launch parameters. The `pre_deployed_constellation` scenario builds its
 * initial marking as code (`range(...).map(...)`) from scenario parameters.
 *
 * See `docs/examples.md` (Probabilistic Satellite Launcher).
 */
export const probabilisticSatellitesSDCPN: {
  title: string;
  petriNetDefinition: SDCPN;
} = {
  title: "Probabilistic Satellite Launcher",
  petriNetDefinition: {
    description:
      "Orbital mechanics simulation: satellites launch stochastically into orbit around a central body, a gravitational ODE integrates their position and velocity, and collisions between satellites or crashes into the planet turn them into debris.",
    places: [
      {
        id: "Space",
        showAsInitialState: true,
        description:
          "Satellites in orbit. The orbit dynamics integrate each one's position and velocity under the planet's gravity, and a custom visualizer draws them around the planet.",
        colorId: "Satellite",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "SatelliteOrbitDynamics" }],
        visualizerCode: `const { satellite_radius, planet_radius } = parameters;

return (
  <Visualizer.Svg
    viewBox="-400 -300 800 600"
    navigation="pan-zoom"
    backgroundColor="#000014"
  >
    {/* Planet at center */}
    <circle
      cx={0}
      cy={0}
      r={planet_radius}
      fill="#2196f3"
      stroke="#1976d2"
      strokeWidth="2"
    />

    {/* Satellites */}
    {tokens.map(({ x, y, direction, velocity }, index) => {
      return (
        <g key={index}>
          {/* Satellite */}
          <circle
            cx={x}
            cy={y}
            r={satellite_radius}
            fill="#ff5722"
            stroke="#d84315"
            strokeWidth="1"
          />

          {/* Velocity vector indicator */}
          {velocity > 0 && (
            <line
              x1={x}
              y1={y}
              x2={x + Math.cos(direction) * Math.log(velocity) * 10}
              y2={y + Math.sin(direction) * Math.log(velocity) * 10}
              stroke="#ffc107"
              strokeWidth="2"
              markerEnd="url(#arrowhead)"
            />
          )}
        </g>
      );
    })}

    {/* Arrow marker for velocity vectors */}
    <defs>
      <marker
        id="arrowhead"
        markerWidth="8"
        markerHeight="8"
        refX="7"
        refY="4"
        orient="auto"
        markerUnits="strokeWidth"
      >
        <polygon
          points="0 0, 8 4, 0 8"
          fill="#ffc107"
          stroke="#f57f17"
          strokeWidth="0.5"
        />
      </marker>
    </defs>
  </Visualizer.Svg>
);`,
        x: 1 * GRID_SIZE,
        y: 6 * GRID_SIZE,
      },
      {
        id: "Debris",
        description:
          "Defunct objects left by collisions and crashes, frozen at the point of impact with zero velocity.",
        colorId: "Satellite",
        dynamicsEnabled: false,
        x: 36 * GRID_SIZE,
        y: 6 * GRID_SIZE,
      },
    ],
    transitions: [
      {
        id: "Collision",
        description:
          "Two satellites whose surfaces come within the collision threshold collide and become two pieces of stationary debris at the impact point.",
        inputArcs: [
          {
            placeId: "Space",
            weight: 2,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Debris",
            weight: 2,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `// Check if two satellites collide (are within collision threshold)
const { collision_threshold, satellite_radius } = parameters;

// Get the two satellites
const [a, b] = input.Space;

// Calculate distance between satellites
const distance = Math.hypot(b.x - a.x, b.y - a.y);

// Collision occurs when the satellite surfaces are within the threshold
return distance < satellite_radius * 2 + collision_threshold;`,
        transitionKernelCode: `// When satellites collide, they become debris (lose velocity)
// Both satellites become stationary debris at their collision point
return {
  Debris: [
    // Position preserved, direction and velocity zeroed
    {
      x: input.Space[0].x,
      y: input.Space[0].y,
      velocity: 0,
      direction: 0
    },
    {
      x: input.Space[1].x,
      y: input.Space[1].y,
      velocity: 0,
      direction: 0
    },
  ]
};`,
        x: 18 * GRID_SIZE,
        y: 12 * GRID_SIZE,
      },
      {
        id: "Crash",
        description:
          "A satellite that falls within the crash threshold of the planet surface crashes and becomes debris at the crash site.",
        inputArcs: [
          {
            placeId: "Space",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Debris",
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `// Check if satellite crashes into planet (within crash threshold of origin)
const { planet_radius, crash_threshold, satellite_radius } = parameters;

// Get satellite position
const { x, y } = input.Space[0];

// Calculate distance from planet center (origin)
const distance = Math.hypot(x, y);

// Crash occurs if satellite is too close to planet
return distance < planet_radius + crash_threshold + satellite_radius;`,
        transitionKernelCode: `// When satellite crashes into planet, it becomes debris at crash site
return {
  Debris: [
    {
      // Position preserved, direction and velocity zeroed
      x: input.Space[0].x,
      y: input.Space[0].y,
      direction: 0,
      velocity: 0
    },
  ]
};`,
        x: 18 * GRID_SIZE,
        y: 1 * GRID_SIZE,
      },
      {
        id: "LaunchSatellite",
        description:
          "Launches a new satellite at the configured rate, placing it at a uniformly sampled angle on the launch altitude with a Gaussian initial velocity.",
        inputArcs: [],
        outputArcs: [
          {
            placeId: "Space",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `return parameters.launch_rate;`,
        transitionKernelCode: `const { planet_radius, altitude, initial_velocity } = parameters;

const distance = planet_radius + altitude;
const angle = Distribution.Uniform(0, Math.PI * 2);

return {
  Space: [
    {
      x: angle.map(a => Math.cos(a) * distance),
      y: angle.map(a => Math.sin(a) * distance),
      direction: Distribution.Uniform(0, Math.PI * 2),
      velocity: Distribution.Gaussian(initial_velocity, initial_velocity * 0.1)
    }
  ],
};`,
        x: -17 * GRID_SIZE,
        y: 2 * GRID_SIZE,
      },
    ],
    types: [
      {
        id: "Satellite",
        description:
          "An orbiting object described by its position relative to the planet centre (x, y), heading, and speed.",
        iconSlug: "9a8b7c6d-5e4f-3a2b-1c0d-9e8f7a6b5c4d",
        displayColor: "#1E90FF",
        elements: [
          {
            id: "x",
            type: "real",
          },
          {
            id: "y",
            type: "real",
          },
          {
            id: "direction",
            type: "real",
          },
          {
            id: "velocity",
            type: "real",
          },
        ],
      },
    ],
    differentialEquations: [
      {
        id: "SatelliteOrbitDynamics",
        colorId: "Satellite",
        arity: 1,
        code: `// Example of ODE for one satellite in orbit (simplified)
const mu = parameters.gravitational_constant; // Gravitational parameter

const { x, y, direction, velocity } = token;
const r = Math.hypot(x, y); // Distance to planet center

// Gravitational acceleration vector (points toward origin)
const ax = (-mu * x) / (r * r * r);
const ay = (-mu * y) / (r * r * r);

// Return the derivatives of this satellite
return {
  x: velocity * Math.cos(direction),
  y: velocity * Math.sin(direction),
  direction: (-ax * Math.sin(direction) + ay * Math.cos(direction)) / velocity,
  velocity: ax * Math.cos(direction) + ay * Math.sin(direction),
};`,
      },
    ],
    parameters: [
      {
        id: "planet_radius",
        name: "Planet Radius",
        type: "real",
        defaultValue: "50.0",
      },
      {
        id: "satellite_radius",
        name: "Satellite Radius",
        type: "real",
        defaultValue: "4.0",
      },
      {
        id: "collision_threshold",
        name: "Collision Threshold",
        type: "real",
        defaultValue: "10.0",
      },
      {
        id: "crash_threshold",
        name: "Crash Threshold",
        type: "real",
        defaultValue: "5.0",
      },
      {
        id: "gravitational_constant",
        name: "Gravitational Constant",
        type: "real",
        defaultValue: "400000.0",
      },
      {
        id: "altitude",
        name: "Altitude",
        type: "real",
        defaultValue: "40.0",
      },
      {
        id: "launch_rate",
        name: "Launch Rate",
        type: "real",
        defaultValue: "0.5",
      },
      {
        id: "initial_velocity",
        name: "Initial Velocity",
        type: "real",
        defaultValue: "67.0",
      },
    ],
    metrics: [
      {
        id: "satellites_in_orbit",
        description:
          "Number of satellites currently in orbit (the Space place).",
        code: `return state.places.Space.count;`,
      },
      {
        id: "debris_objects",
        description:
          "Number of defunct objects produced by collisions and crashes.",
        code: `return state.places.Debris.count;`,
      },
      {
        id: "average_orbital_radius",
        description:
          "Mean distance of orbiting satellites from the planet centre (the origin).",
        code: `const sats = state.places.Space.tokens;
if (sats.length === 0) return 0;
return sats.reduce((sum, s) => sum + Math.hypot(s.x, s.y), 0) / sats.length;`,
      },
      {
        id: "average_orbital_speed",
        description: "Mean speed of the satellites currently in orbit.",
        code: `const sats = state.places.Space.tokens;
if (sats.length === 0) return 0;
return sats.reduce((sum, s) => sum + s.velocity, 0) / sats.length;`,
      },
    ],
    scenarios: [
      {
        id: "moon_orbit",
        description:
          "Low gravity, small body. Satellites drift in gentle arcs around a lunar-mass body.",
        scenarioParameters: [
          { type: "real", id: "launch_rate", default: 0.3 },
          {
            type: "real",
            id: "satellite_initial_altitude",
            default: 20,
          },
          {
            type: "real",
            id: "satellite_initial_velocity",
            default: 11,
          },
        ],
        parameterOverrides: {
          // Planet-specific (hardcoded): gravitational_constant, planet_radius
          gravitational_constant: "5000",
          planet_radius: "14",
          // Forwarded from scenario parameters
          launch_rate: "scenario.launch_rate",
          altitude: "scenario.satellite_initial_altitude",
          initial_velocity: "scenario.satellite_initial_velocity",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "launch_rate",
                type: "real",
                expression: "0.3",
                exposed: true,
                optimize: null,
              },
              {
                name: "satellite_initial_altitude",
                type: "real",
                expression: "20",
                exposed: true,
                optimize: null,
              },
              {
                name: "satellite_initial_velocity",
                type: "real",
                expression: "11",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "gravitational_constant",
                expression: "5000",
                optimize: null,
              },
              {
                parameterId: "planet_radius",
                expression: "14",
                optimize: null,
              },
              {
                parameterId: "launch_rate",
                expression: "scenario.launch_rate",
                optimize: null,
              },
              {
                parameterId: "altitude",
                expression: "scenario.satellite_initial_altitude",
                optimize: null,
              },
              {
                parameterId: "initial_velocity",
                expression: "scenario.satellite_initial_velocity",
                optimize: null,
              },
            ],
            places: {},
          },
        },
      },
      {
        id: "earth_orbit",
        description:
          "Standard Earth gravity. High orbital velocities with frequent launches into low orbit.",
        scenarioParameters: [
          { type: "real", id: "launch_rate", default: 0.5 },
          {
            type: "real",
            id: "satellite_initial_altitude",
            default: 40,
          },
          {
            type: "real",
            id: "satellite_initial_velocity",
            default: 67,
          },
        ],
        parameterOverrides: {
          gravitational_constant: "400000",
          planet_radius: "50",
          launch_rate: "scenario.launch_rate",
          altitude: "scenario.satellite_initial_altitude",
          initial_velocity: "scenario.satellite_initial_velocity",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "launch_rate",
                type: "real",
                expression: "0.5",
                exposed: true,
                optimize: null,
              },
              {
                name: "satellite_initial_altitude",
                type: "real",
                expression: "40",
                exposed: true,
                optimize: null,
              },
              {
                name: "satellite_initial_velocity",
                type: "real",
                expression: "67",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "gravitational_constant",
                expression: "400000",
                optimize: null,
              },
              {
                parameterId: "planet_radius",
                expression: "50",
                optimize: null,
              },
              {
                parameterId: "launch_rate",
                expression: "scenario.launch_rate",
                optimize: null,
              },
              {
                parameterId: "altitude",
                expression: "scenario.satellite_initial_altitude",
                optimize: null,
              },
              {
                parameterId: "initial_velocity",
                expression: "scenario.satellite_initial_velocity",
                optimize: null,
              },
            ],
            places: {},
          },
        },
      },
      {
        id: "mars_orbit",
        description:
          "Intermediate gravity between Moon and Earth. Moderate orbital speeds with a thin atmosphere margin.",
        scenarioParameters: [
          { type: "real", id: "launch_rate", default: 0.4 },
          {
            type: "real",
            id: "satellite_initial_altitude",
            default: 25,
          },
          {
            type: "real",
            id: "satellite_initial_velocity",
            default: 29,
          },
        ],
        parameterOverrides: {
          gravitational_constant: "43000",
          planet_radius: "27",
          launch_rate: "scenario.launch_rate",
          altitude: "scenario.satellite_initial_altitude",
          initial_velocity: "scenario.satellite_initial_velocity",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "launch_rate",
                type: "real",
                expression: "0.4",
                exposed: true,
                optimize: null,
              },
              {
                name: "satellite_initial_altitude",
                type: "real",
                expression: "25",
                exposed: true,
                optimize: null,
              },
              {
                name: "satellite_initial_velocity",
                type: "real",
                expression: "29",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "gravitational_constant",
                expression: "43000",
                optimize: null,
              },
              {
                parameterId: "planet_radius",
                expression: "27",
                optimize: null,
              },
              {
                parameterId: "launch_rate",
                expression: "scenario.launch_rate",
                optimize: null,
              },
              {
                parameterId: "altitude",
                expression: "scenario.satellite_initial_altitude",
                optimize: null,
              },
              {
                parameterId: "initial_velocity",
                expression: "scenario.satellite_initial_velocity",
                optimize: null,
              },
            ],
            places: {},
          },
        },
      },
      {
        id: "solar_orbit",
        description:
          "Massive central body with extreme gravity. Satellites need very high velocities to maintain distant orbits.",
        scenarioParameters: [
          { type: "real", id: "launch_rate", default: 0.6 },
          {
            type: "real",
            id: "satellite_initial_altitude",
            default: 50,
          },
          {
            type: "real",
            id: "satellite_initial_velocity",
            default: 196,
          },
        ],
        parameterOverrides: {
          gravitational_constant: "5000000",
          planet_radius: "80",
          launch_rate: "scenario.launch_rate",
          altitude: "scenario.satellite_initial_altitude",
          initial_velocity: "scenario.satellite_initial_velocity",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "launch_rate",
                type: "real",
                expression: "0.6",
                exposed: true,
                optimize: null,
              },
              {
                name: "satellite_initial_altitude",
                type: "real",
                expression: "50",
                exposed: true,
                optimize: null,
              },
              {
                name: "satellite_initial_velocity",
                type: "real",
                expression: "196",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "gravitational_constant",
                expression: "5000000",
                optimize: null,
              },
              {
                parameterId: "planet_radius",
                expression: "80",
                optimize: null,
              },
              {
                parameterId: "launch_rate",
                expression: "scenario.launch_rate",
                optimize: null,
              },
              {
                parameterId: "altitude",
                expression: "scenario.satellite_initial_altitude",
                optimize: null,
              },
              {
                parameterId: "initial_velocity",
                expression: "scenario.satellite_initial_velocity",
                optimize: null,
              },
            ],
            places: {},
          },
        },
      },
      {
        id: "pre_deployed_constellation",
        description:
          "Starts with a configurable number of satellites already in orbit, evenly spaced in a ring around the planet. A dynamic row in the ad-hoc scenario form generates the initial state from the scenario parameters.",
        scenarioParameters: [
          { type: "integer", id: "number_of_satellites", default: 8 },
          { type: "real", id: "initial_altitude", default: 40 },
        ],
        parameterOverrides: {},
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "number_of_satellites",
                type: "integer",
                expression: "8",
                exposed: true,
                optimize: null,
              },
              {
                name: "initial_altitude",
                type: "real",
                expression: "40",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [],
            places: {
              Space: {
                kind: "coloured",
                variables: [
                  {
                    name: "distanceToCenter",
                    type: "real",
                    expression:
                      "parameters.planet_radius + scenario.initial_altitude",
                    optimize: null,
                  },
                  {
                    name: "orbitalSpeed",
                    type: "real",
                    expression:
                      "Math.sqrt(\n  parameters.gravitational_constant / distanceToCenter,\n)",
                    optimize: null,
                  },
                  {
                    name: "angle",
                    type: "real",
                    expression:
                      "Math.PI * 2 * (i / scenario.number_of_satellites)",
                    optimize: null,
                  },
                ],
                rows: [
                  {
                    kind: "template",
                    count: {
                      expression: "scenario.number_of_satellites",
                      optimize: null,
                    },
                    cells: [
                      {
                        expression: "Math.cos(angle) * distanceToCenter",
                        optimize: null,
                      },
                      {
                        expression: "Math.sin(angle) * distanceToCenter",
                        optimize: null,
                      },
                      {
                        expression: "angle + Math.PI / 2",
                        optimize: null,
                      },
                      {
                        expression: "orbitalSpeed",
                        optimize: null,
                      },
                    ],
                  },
                ],
                sharedColumns: {},
              },
            },
          },
        },
      },
    ],
  },
};
