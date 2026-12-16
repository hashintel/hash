import type { Scenario, SDCPN } from "@hashintel/petrinaut-core";

/** Where the file of each model the scene draws is. */
export type SatellitesSceneModels = {
  earth: string;
  moon: string;
  mars: string;
  satellite: string;
  debris: string;
  sky: string;
};

const spaceId = "6ce75515-a4b9-404c-9a0a-248a5d8e5656";
const debrisId = "b51a7128-9622-4b3a-8c43-b118ef147d44";
const wreckageId = "e4a4bfaf-9d17-4d21-a356-f7bb1c5d45aa";
const satelliteTypeId = "5415ab66-2ee7-4f0d-8420-7b9b7d89c7c8";
const orbitalMotionId = "da2991f4-c5e1-4b3a-a071-668d51aecc5d";

const parameterIds = {
  planetRadius: "aa82e06c-7145-4a80-8974-06e02de36b33",
  satelliteRadius: "cfe8901c-c5d7-400e-a80d-54ec0f7e993f",
  collisionThreshold: "855a6071-b231-489a-aed1-b7a914c06c1c",
  crashThreshold: "d5ae5166-4e0c-46af-9995-f6d3ce215897",
  gravitationalConstant: "10e085bb-6b9d-4f6e-a570-28fc3e4988d5",
  altitude: "4e50a68a-1955-44ad-a796-49e51d562efb",
  launchRate: "fe5323a9-8fc7-46b5-84cb-be80e0e45c3c",
  initialVelocity: "e5df54f3-2d10-4e9c-98ae-264ace5b1fc4",
  maxInclination: "59bb8476-f5a8-4079-b4b4-5b6171e1b0b6",
  body: "a499f2de-beee-4efe-a23c-dbd37298f3bc",
  debrisLifetime: "8b4091e4-342a-4468-9393-d1f83270a15b",
} as const;

/**
 * Where a satellite is, from its orbit: `x`, `y` and `z` of the token bound
 * to `name`, with `y` through the planet's north pole. The same three turns
 * the scene makes with nested groups, written out for a guard to read.
 */
const positionOf = (name: string): string => `const ${name}Radius =
  ${name}.latus_rectum / (1 + ${name}.eccentricity * Math.cos(${name}.anomaly));
const ${name}Along = ${name}.apsis + ${name}.anomaly;
const ${name}X =
  ${name}Radius *
  (Math.cos(${name}Along) * Math.cos(${name}.node) -
    Math.sin(${name}Along) * Math.cos(${name}.inclination) * Math.sin(${name}.node));
const ${name}Y = ${name}Radius * Math.sin(${name}Along) * Math.sin(${name}.inclination);
const ${name}Z =
  -${name}Radius *
  (Math.cos(${name}Along) * Math.sin(${name}.node) +
    Math.sin(${name}Along) * Math.cos(${name}.inclination) * Math.cos(${name}.node));`;

const orbit = (name: string): string => `{
      node: ${name}.node,
      inclination: ${name}.inclination,
      apsis: ${name}.apsis,
      latus_rectum: ${name}.latus_rectum,
      eccentricity: ${name}.eccentricity,
      anomaly: ${name}.anomaly,
    }`;

/** Shifts every line of `code` that has text right by `depth` spaces. */
const indented = (code: string, depth: number): string =>
  code
    .split("\n")
    .map((line) => (line === "" ? line : `${" ".repeat(depth)}${line}`))
    .join("\n");

/**
 * The three turns that lay an orbit out, then `content` at the orbit's node,
 * `x` pointing away from the planet and `y` along the orbit's axis.
 */
const onOrbit = (
  content: string,
): string => `<group rotation={[0, orbit.node, 0]}>
  <group rotation={[orbit.inclination, 0, 0]}>
    <group rotation={[0, orbit.apsis + orbit.anomaly, 0]}>
${indented(content, 6)}
    </group>
  </group>
</group>`;

/** One of `content` on the orbit of each token of `tokens`, `radius` from the planet's centre. */
const inOrbit = (
  tokens: string,
  content: string,
): string => `{${tokens}.map((orbit) => {
  const radius =
    orbit.latus_rectum / (1 + orbit.eccentricity * Math.cos(orbit.anomaly));
  return (
${indented(onOrbit(content), 4)}
  );
})}`;

/** One of `content` where the orbit of each token of `tokens` met the ground. */
const onGround = (
  tokens: string,
  content: string,
): string => `{${tokens}.map((orbit) => (
${indented(onOrbit(content), 2)}
))}`;

const satellites = (tokens: string): string =>
  inOrbit(
    tokens,
    `<model
  name="satellite"
  size={craft}
  position={[radius, -craft / 2, 0]}
/>`,
  );

const debris = (
  tokens: string,
): string => `{/* Debris keeps to its orbit and tumbles as it goes. */}
${inOrbit(
  tokens,
  `<model
  name="debris"
  size={craft * 0.6}
  position={[radius, 0, 0]}
  rotation={[orbit.anomaly * 3, orbit.anomaly * 5, 0]}
/>`,
)}`;

const wrecks = (
  tokens: string,
): string => `{/* A wreck lies where its satellite came down, on a scorched patch. */}
${onGround(
  tokens,
  `<cylinder
  radius={craft * 0.4}
  height={planet_radius * 0.01}
  position={[planet_radius, 0, 0]}
  rotation={[0, 0, Math.PI / 2]}
  color="#2b2622"
  opacity={0.55}
/>
<model
  name="debris"
  size={craft * 0.45}
  position={[planet_radius, 0, 0]}
  rotation={[0, 0, -Math.PI / 2]}
/>`,
)}`;

const air = `{/* The air a satellite burns up in: as deep as the crash threshold. */}
<sphere
  radius={planet_radius + crash_threshold}
  color="#a9cdea"
  opacity={0.1}
/>`;

/**
 * The code of a scene: `comment` above it, the files of the models it draws,
 * and `content`, drawn in lengths divided by the planet's radius, so one
 * viewer frames every body.
 */
const sceneCode = (scene: {
  comment: string;
  models: Partial<SatellitesSceneModels>;
  backdrop?: string;
  content: string[];
}): string => `${scene.comment}
const { planet_radius, satellite_radius, crash_threshold, body } = parameters;
const craft = satellite_radius * 2.5;

return (
  <Visualizer.Scene
    backgroundColor="#05070d"
    camera={[1.9, 2.7, 6.9]}
    target={[0, 0, 0]}
    navigation="orbit"
    models={{
${Object.entries(scene.models)
  .map(([name, url]) => `      ${name}: ${JSON.stringify(url)},`)
  .join("\n")}
    }}
  >
${scene.backdrop === undefined ? "" : `${indented(scene.backdrop, 4)}\n`}    <group scale={1 / planet_radius}>
${indented(scene.content.join("\n\n"), 6)}
    </group>
  </Visualizer.Scene>
);`;

/** The net's picture: the planet with its surface, under the stars, and every place around it. */
const netSceneCode = (models: SatellitesSceneModels): string =>
  sceneCode({
    comment: `// Draws the planet and everything around it. Lengths are divided by the
// planet's radius, so one viewer frames every body.`,
    models,
    backdrop: `<model name="sky" size={300} position={[0, -150, 0]} />`,
    content: [
      `<model
  name={body === 1 ? "moon" : body === 2 ? "mars" : "earth"}
  size={planet_radius * 2}
  position={[0, -planet_radius, 0]}
/>
${air}`,
      satellites("places.Space.tokens"),
      debris("places.Debris.tokens"),
      wrecks("places.Wreckage.tokens"),
    ],
  });

/**
 * A second picture of the net, flat: every satellite as a dot, its place on
 * its orbit across and its height over the ground up. It names no model.
 */
const altitudesCode = `// Draws every satellite as a dot: how far along its orbit it is, across,
// against its height over the ground, up. The band at the bottom is the air
// a satellite burns up in.
const { planet_radius, crash_threshold, altitude } = parameters;
const top = Math.max(altitude * 2, crash_threshold * 4);
const left = 44;
const plotWidth = width - left - 12;
const plotHeight = height - 34;
return (
  <Visualizer.Svg>
    <rect width={width} height={height} fill="#05070d" />
    <rect
      x={left}
      y={10 + plotHeight * (1 - crash_threshold / top)}
      width={plotWidth}
      height={(plotHeight * crash_threshold) / top}
      fill="#a9cdea"
      opacity="0.18"
    />
    <line x1={left} y1={10 + plotHeight} x2={left + plotWidth} y2={10 + plotHeight} stroke="#3b4557" />
    <line x1={left} y1="10" x2={left} y2={10 + plotHeight} stroke="#3b4557" />
    <text x={left - 6} y="18" fontSize="9" textAnchor="end" fill="#8b95a7">{Math.round(top)}</text>
    <text x={left - 6} y={10 + plotHeight} fontSize="9" textAnchor="end" fill="#8b95a7">0</text>
    {places.Space.tokens.map((orbit, index) => {
      const above =
        orbit.latus_rectum / (1 + orbit.eccentricity * Math.cos(orbit.anomaly)) -
        planet_radius;
      const turns = (orbit.apsis + orbit.anomaly) / (2 * Math.PI);
      return (
        <circle
          key={index}
          cx={left + (turns - Math.floor(turns)) * plotWidth}
          cy={10 + plotHeight * (1 - Math.min(1, Math.max(0, above / top)))}
          r="2.5"
          fill="#f4f1e8"
        />
      );
    })}
    <text x={left} y={height - 8} fontSize="10" fill="#8b95a7">
      {places.Space.count} in orbit, {places.Debris.count} debris, {places.Wreckage.count} wrecked
    </text>
  </Visualizer.Svg>
);`;

/**
 * A place's picture: its own tokens around a plain globe in the body's
 * colour, with a line for its equator. A scene names the file of each model it draws, and a file that
 * holds its models holds them once for each scene that names them. So a
 * place draws no planet model and no sky, and names the one model of its
 * tokens.
 */
const placeSceneCode = (place: {
  shows: string;
  models: Partial<SatellitesSceneModels>;
  tokens: string;
}): string =>
  sceneCode({
    comment: `// Draws ${place.shows} around a plain globe. The net's own
// picture, in the Visualizers list, has every place and the planet's surface.`,
    models: place.models,
    content: [
      `<sphere
  radius={planet_radius}
  color={body === 1 ? "#8d9096" : body === 2 ? "#a2674a" : "#44708a"}
/>
{/* The equator, which an orbit's tilt is measured from. */}
<cylinder
  radius={planet_radius * 1.004}
  height={planet_radius * 0.014}
  color="#e6edf2"
  opacity={0.3}
/>
${air}`,
      place.tokens,
    ],
  });

type Body = {
  name: string;
  title: string;
  description: string;
  /** The value of `body` that picks this body's model. */
  body: number;
  gravitationalConstant: number;
  planetRadius: number;
  satelliteRadius: number;
  collisionThreshold: number;
  crashThreshold: number;
  launchRate: number;
  altitude: number;
  velocity: number;
};

const bodies: Body[] = [
  {
    name: "EarthOrbit",
    title: "Earth Orbit",
    description:
      "Earth's gravity: fast satellites, launched often, in low orbits tilted up to sixty degrees.",
    body: 0,
    gravitationalConstant: 400_000,
    planetRadius: 50,
    satelliteRadius: 4,
    collisionThreshold: 6,
    crashThreshold: 5,
    launchRate: 0.5,
    altitude: 40,
    velocity: 67,
  },
  {
    name: "MoonOrbit",
    title: "Moon Orbit",
    description:
      "A small body with weak gravity: slow satellites in wide, gentle orbits.",
    body: 1,
    gravitationalConstant: 5000,
    planetRadius: 14,
    satelliteRadius: 1.2,
    collisionThreshold: 2,
    crashThreshold: 0.6,
    launchRate: 0.3,
    altitude: 20,
    velocity: 12.2,
  },
  {
    name: "MarsOrbit",
    title: "Mars Orbit",
    description:
      "Between the two: a planet half the size of Earth with a thin layer of air.",
    body: 2,
    gravitationalConstant: 43_000,
    planetRadius: 27,
    satelliteRadius: 2.2,
    collisionThreshold: 3.5,
    crashThreshold: 1.6,
    launchRate: 0.4,
    altitude: 25,
    velocity: 28.9,
  },
];

const constant = (parameterId: string, value: number) => ({
  parameterId,
  expression: String(value),
  optimize: null,
});

const forwarded = (parameterId: string, variable: string) => ({
  parameterId,
  expression: `scenario.${variable}`,
  optimize: null,
});

const exposed = (
  name: string,
  value: number,
  type: "real" | "integer" = "real",
) => ({
  name,
  type,
  expression: String(value),
  exposed: true,
  optimize: null,
});

/** A scenario that sets a body's gravity, size and look, and leaves its launches adjustable. */
const bodyScenario = (body: Body): Scenario => {
  const id = `scenario__${body.name.replace(/Orbit$/u, "").toLowerCase()}_orbit`;
  const variables = [
    exposed("launch_rate", body.launchRate),
    exposed("satellite_initial_altitude", body.altitude),
    exposed("satellite_initial_velocity", body.velocity),
  ];
  const netParameters = [
    constant(parameterIds.body, body.body),
    constant(parameterIds.gravitationalConstant, body.gravitationalConstant),
    constant(parameterIds.planetRadius, body.planetRadius),
    constant(parameterIds.satelliteRadius, body.satelliteRadius),
    constant(parameterIds.collisionThreshold, body.collisionThreshold),
    constant(parameterIds.crashThreshold, body.crashThreshold),
    forwarded(parameterIds.launchRate, "launch_rate"),
    forwarded(parameterIds.altitude, "satellite_initial_altitude"),
    forwarded(parameterIds.initialVelocity, "satellite_initial_velocity"),
  ];

  return {
    id,
    name: body.name,
    title: body.title,
    description: body.description,
    scenarioParameters: variables.map((variable) => ({
      id: `${id}__param__${variable.name}`,
      type: variable.type,
      name: variable.name,
      default: Number(variable.expression),
    })),
    parameterOverrides: Object.fromEntries(
      netParameters.map(({ parameterId, expression }) => [
        parameterId,
        expression,
      ]),
    ),
    initialState: {
      type: "adhoc",
      content: { variables, netParameters, places: {} },
    },
  };
};

const constellationId = "scenario__constellation";

/**
 * Satellites already up when the run starts: `planes` rings at one tilt,
 * their nodes spread around the equator, each ring's satellites evenly
 * spaced and offset from the ring before. Nothing is launched.
 */
const constellationScenario: Scenario = {
  id: constellationId,
  name: "Constellation",
  title: "Constellation",
  description:
    "Starts with rings of satellites already in circular orbits at one tilt, their nodes spread around the equator, and launches nothing. The rings cross without touching for as long as the spacing holds.",
  scenarioParameters: [
    {
      id: `${constellationId}__param__planes`,
      type: "integer",
      name: "planes",
      default: 4,
    },
    {
      id: `${constellationId}__param__satellites_per_plane`,
      type: "integer",
      name: "satellites_per_plane",
      default: 6,
    },
    {
      id: `${constellationId}__param__tilt`,
      type: "real",
      name: "tilt",
      default: 55,
    },
  ],
  parameterOverrides: { [parameterIds.launchRate]: "0" },
  initialState: {
    type: "adhoc",
    content: {
      variables: [
        exposed("planes", 4, "integer"),
        exposed("satellites_per_plane", 6, "integer"),
        exposed("tilt", 55),
      ],
      netParameters: [constant(parameterIds.launchRate, 0)],
      places: {
        [spaceId]: {
          kind: "coloured",
          variables: [
            {
              name: "plane",
              type: "integer",
              expression: "i % scenario.planes",
              optimize: null,
            },
            {
              name: "seat",
              type: "integer",
              expression: "Math.floor(i / scenario.planes)",
              optimize: null,
            },
          ],
          rows: [
            {
              kind: "template",
              count: {
                expression: "scenario.planes * scenario.satellites_per_plane",
                optimize: null,
              },
              cells: [
                {
                  expression: "(Math.PI * 2 * plane) / scenario.planes",
                  optimize: null,
                },
                {
                  expression: "(scenario.tilt * Math.PI) / 180",
                  optimize: null,
                },
                { expression: "0", optimize: null },
                {
                  expression: "parameters.planet_radius + parameters.altitude",
                  optimize: null,
                },
                { expression: "0", optimize: null },
                {
                  expression:
                    "(Math.PI * 2 * (seat + plane / scenario.planes)) /\n  scenario.satellites_per_plane",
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
};

/**
 * The Satellite Launcher in three dimensions. A satellite token is its
 * orbit, the six numbers a catalogue of satellites keeps, and the dynamics
 * move the one of them that changes. The net's first visualizer draws the
 * planet, the satellites, the debris and the wrecks as a `Visualizer.Scene`,
 * each a model whose file `models` names. Its second is flat: the height of
 * every satellite along its orbit. Each place has a visualizer too, a scene
 * of its own tokens.
 */
export const satellitesSceneNet = (models: SatellitesSceneModels): SDCPN => ({
  description:
    "Satellites launch from the equator into orbits at every tilt around a planet. Each one keeps to its orbit until it meets another or comes down, and a 3D scene draws the planet, the satellites, the debris and the wrecks. Each place has a scene of its own tokens around a plain globe.",
  places: [
    {
      id: spaceId,
      name: "Space",
      description:
        "Satellites in orbit. The dynamics move each one along its orbit.",
      colorId: satelliteTypeId,
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: orbitalMotionId }],
      showAsInitialState: true,
      visualizerCode: placeSceneCode({
        shows: "the satellites in orbit",
        models: { satellite: models.satellite },
        tokens: satellites("tokens"),
      }),
      x: 400,
      y: 200,
    },
    {
      id: debrisId,
      name: "Debris",
      description:
        "What two satellites leave when they collide. Each piece keeps to the orbit its satellite had.",
      colorId: satelliteTypeId,
      dynamicsEnabled: true,
      dynamics: [{ differentialEquationId: orbitalMotionId }],
      visualizerCode: placeSceneCode({
        shows: "the debris in orbit",
        models: { debris: models.debris },
        tokens: debris("tokens"),
      }),
      x: 1040,
      y: 90,
    },
    {
      id: wreckageId,
      name: "Wreckage",
      description:
        "Satellites that came down. A wreck stays where its orbit met the air.",
      colorId: satelliteTypeId,
      dynamicsEnabled: false,
      visualizerCode: placeSceneCode({
        shows: "the wrecks on the ground",
        models: { debris: models.debris },
        tokens: wrecks("tokens"),
      }),
      x: 1040,
      y: 310,
    },
  ],
  transitions: [
    {
      id: "950a6635-edce-4555-a0d0-57531e36fee5",
      name: "LaunchSatellite",
      description:
        "Releases a satellite at the launch altitude, at a random point of a random orbit, at a speed close to the one a circular orbit needs.",
      inputArcs: [],
      outputArcs: [{ placeId: spaceId, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.launch_rate;",
      transitionKernelCode: `// A satellite is released level with the ground, so the point of release
// is the lowest or the highest of its orbit: the angle along the orbit
// starts at zero.
const {
  planet_radius,
  altitude,
  gravitational_constant,
  initial_velocity,
  max_inclination,
} = parameters;

const radius = planet_radius + altitude;
// The speed that keeps a satellite at this radius.
const circular = Math.sqrt(gravitational_constant / radius);
const tilt = (max_inclination * Math.PI) / 180;

// One draw of the speed sets the size and the shape of the orbit. Above the
// circular speed the satellite climbs from here, and the eccentricity is
// positive. Below, it sinks from here, and the eccentricity is negative.
const speed = Distribution.Gaussian(initial_velocity, initial_velocity * 0.08);

return {
  Space: [
    {
      node: Distribution.Uniform(0, Math.PI * 2),
      inclination: Distribution.Uniform(-tilt, tilt),
      apsis: Distribution.Uniform(0, Math.PI * 2),
      latus_rectum: speed.map((v) => radius * Math.pow(v / circular, 2)),
      eccentricity: speed.map((v) => Math.pow(v / circular, 2) - 1),
      anomaly: 0,
    },
  ],
};`,
      x: 80,
      y: 200,
    },
    {
      id: "ba9a3a04-a4fd-42c0-bf85-746c6524ec1f",
      name: "Collision",
      description:
        "Two satellites whose surfaces come within the collision threshold collide. Each leaves a piece of debris on the orbit it had.",
      inputArcs: [{ placeId: spaceId, weight: 2, type: "standard" }],
      outputArcs: [{ placeId: debrisId, weight: 2 }],
      lambdaType: "predicate",
      lambdaCode: `// Two satellites collide when they come within the collision threshold.
const { collision_threshold, satellite_radius } = parameters;
const first = input.Space[0];
const second = input.Space[1];

${positionOf("first")}
${positionOf("second")}

return (
  Math.hypot(secondX - firstX, secondY - firstY, secondZ - firstZ) <
  satellite_radius * 2 + collision_threshold
);`,
      transitionKernelCode: `// Each satellite is debris from here on, still on its orbit.
const first = input.Space[0];
const second = input.Space[1];

return {
  Debris: [
    ${orbit("first")},
    ${orbit("second")},
  ],
};`,
      x: 720,
      y: 90,
    },
    {
      id: "bfd6aa52-7b08-4fb5-9ebc-8e9c68864c98",
      name: "Crash",
      description:
        "A satellite whose orbit dips within the crash threshold of the surface comes down, and stays where it did.",
      inputArcs: [{ placeId: spaceId, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: wreckageId, weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: `// A satellite comes down when its orbit takes it into the air.
const { planet_radius, crash_threshold, satellite_radius } = parameters;
const { latus_rectum, eccentricity, anomaly } = input.Space[0];

const radius = latus_rectum / (1 + eccentricity * Math.cos(anomaly));

return radius < planet_radius + crash_threshold + satellite_radius;`,
      transitionKernelCode: `// The wreck keeps the orbit's numbers: they say where it came down.
const satellite = input.Space[0];

return {
  Wreckage: [
    ${orbit("satellite")},
  ],
};`,
      x: 720,
      y: 310,
    },
    {
      id: "ea2ef960-84a7-43ef-9866-a416eba766ef",
      name: "Decay",
      description:
        "The thin air high up slows a piece of debris until it burns up. Each piece lasts the debris lifetime on average.",
      inputArcs: [{ placeId: debrisId, weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "stochastic",
      // The rate of the whole transition: one piece's rate times the pieces up.
      lambdaCode: "return input.Debris.count / parameters.debris_lifetime;",
      transitionKernelCode: "",
      x: 1360,
      y: 90,
    },
  ],
  types: [
    {
      id: satelliteTypeId,
      name: "Satellite",
      description:
        "An orbit and a place on it. `node` is the angle around the equator at which the orbit crosses it going north, `inclination` its tilt from the equator, and `apsis` the angle along the orbit from the node to the point of release. `latus_rectum` is the orbit's size. `eccentricity` is how far it is from a circle: above zero the point of release is its lowest, below zero its highest. `anomaly` is the angle from the point of release to the satellite. Angles are in radians.",
      iconSlug: "circle",
      displayColor: "#7c93b8",
      elements: [
        {
          id: "2c0da369-f079-4ac3-b0e8-e96b509493f3",
          name: "node",
          type: "real",
        },
        {
          id: "bc688700-bf22-44e5-a2b7-ae5712f5c6e6",
          name: "inclination",
          type: "real",
        },
        {
          id: "57098026-1708-48c4-ba24-18b0bbcc4385",
          name: "apsis",
          type: "real",
        },
        {
          id: "e59d16aa-158f-4d40-b47e-76033cfe14c4",
          name: "latus_rectum",
          type: "real",
        },
        {
          id: "c9bc53ee-c35e-44cb-904e-85f6c669f4fc",
          name: "eccentricity",
          type: "real",
        },
        {
          id: "388c6c08-894e-4623-af58-fc2f125d235b",
          name: "anomaly",
          type: "real",
        },
      ],
    },
  ],
  differentialEquations: [
    {
      id: orbitalMotionId,
      colorId: satelliteTypeId,
      name: "OrbitalMotion",
      title: "Orbital Motion",
      arity: 1,
      code: `// Kepler's second law: a satellite sweeps equal areas in equal times, so it
// turns fastest where its orbit is lowest. Gravity changes nothing else of
// the orbit, which is why the other five numbers stand still.
const { latus_rectum, eccentricity, anomaly } = token;

// Never below zero: an orbit with an eccentricity of one or more is open,
// and its satellite stops short of the angle it never reaches.
const reach = Math.max(1 + eccentricity * Math.cos(anomaly), 0);

return {
  node: 0,
  inclination: 0,
  apsis: 0,
  latus_rectum: 0,
  eccentricity: 0,
  anomaly:
    Math.sqrt(parameters.gravitational_constant / Math.pow(latus_rectum, 3)) *
    reach *
    reach,
};`,
    },
  ],
  parameters: [
    {
      id: parameterIds.planetRadius,
      name: "planet_radius",
      title: "Planet Radius",
      type: "real",
      defaultValue: "50.0",
    },
    {
      id: parameterIds.satelliteRadius,
      name: "satellite_radius",
      title: "Satellite Radius",
      type: "real",
      defaultValue: "4.0",
    },
    {
      id: parameterIds.collisionThreshold,
      name: "collision_threshold",
      title: "Collision Threshold",
      type: "real",
      defaultValue: "6.0",
    },
    {
      id: parameterIds.crashThreshold,
      name: "crash_threshold",
      title: "Crash Threshold",
      type: "real",
      defaultValue: "5.0",
    },
    {
      id: parameterIds.gravitationalConstant,
      name: "gravitational_constant",
      title: "Gravitational Constant",
      type: "real",
      defaultValue: "400000.0",
    },
    {
      id: parameterIds.altitude,
      name: "altitude",
      title: "Launch Altitude",
      type: "real",
      defaultValue: "40.0",
    },
    {
      id: parameterIds.launchRate,
      name: "launch_rate",
      title: "Launch Rate",
      type: "real",
      defaultValue: "0.5",
    },
    {
      id: parameterIds.initialVelocity,
      name: "initial_velocity",
      title: "Launch Velocity",
      type: "real",
      defaultValue: "67.0",
    },
    {
      id: parameterIds.maxInclination,
      name: "max_inclination",
      title: "Greatest Inclination (degrees)",
      type: "real",
      defaultValue: "60.0",
    },
    {
      id: parameterIds.debrisLifetime,
      name: "debris_lifetime",
      title: "Debris Lifetime",
      type: "real",
      defaultValue: "25.0",
    },
    {
      id: parameterIds.body,
      name: "body",
      title: "Body Drawn (0 Earth, 1 Moon, 2 Mars)",
      type: "integer",
      defaultValue: "0",
    },
  ],
  metrics: [
    {
      id: "metric__satellites_in_orbit",
      name: "SatellitesInOrbit",
      title: "Satellites in orbit",
      description: "Number of working satellites in orbit.",
      code: "return state.places.Space.count;",
    },
    {
      id: "metric__debris_in_orbit",
      name: "DebrisInOrbit",
      title: "Debris in orbit",
      description: "Number of pieces of debris collisions have left in orbit.",
      code: "return state.places.Debris.count;",
    },
    {
      id: "metric__crashes",
      name: "Crashes",
      title: "Crashes",
      description: "Number of satellites that have come down.",
      code: "return state.places.Wreckage.count;",
    },
    {
      id: "metric__average_altitude",
      name: "AverageAltitude",
      title: "Average altitude",
      description:
        "Mean height of the working satellites above the planet's surface.",
      code: `const satellites = state.places.Space.tokens;
if (satellites.length === 0) return 0;
return (
  satellites.reduce(
    (sum, s) => sum + s.latus_rectum / (1 + s.eccentricity * Math.cos(s.anomaly)),
    0,
  ) /
    satellites.length -
  parameters.planet_radius
);`,
    },
  ],
  scenarios: [...bodies.map(bodyScenario), constellationScenario],
  visualizers: [
    { id: "visualizer__orbits", name: "Orbits", code: netSceneCode(models) },
    {
      id: "visualizer__altitudes",
      name: "Altitudes",
      code: altitudesCode,
    },
  ],
});
