import type { SDCPN } from "@hashintel/petrinaut-core";

const bottleType = "d35146e8-e74f-479b-9cf9-67401fa7d1ab";
const clock = "de1b4e7e-f611-49dc-8406-8e44778f9b90";
const readClock = { placeId: clock, type: "read", weight: 1 } as const;

// A handoff changes ownership without advancing the clock. All distances
// below are in pockets travelled since admission, not time in a place.
const stages = [
  {
    place: "Infeed",
    id: "1de393fa-8f25-4e06-b4a3-71a5d4d52a8d",
    transition: "Load",
    transitionId: "7efdfd29-eff7-4e10-a03b-3d88c6d3f6f6",
    end: 10,
  },
  {
    place: "Rinsing",
    id: "e884ca3c-a9ce-4590-aacd-73b027371c4a",
    transition: "Rinsed",
    transitionId: "373c6ab8-6d2e-4d76-b289-69b838952807",
    end: 22,
  },
  {
    place: "Filling",
    id: "7cb6d580-59ce-4089-bfca-e99e33647c68",
    transition: "Transfer",
    transitionId: "f72142b7-e294-4d1c-934d-3944a66376e3",
    end: 47,
  },
  {
    place: "Capping",
    id: "a7197dcc-b6da-4dc4-83b2-8db37c79fdcd",
    transition: "Discharge",
    transitionId: "df5ad8c0-dc38-451b-bee4-b8cffc4ced2b",
    end: 50,
  },
  {
    place: "Outfeed",
    id: "1a908a21-9d9a-4519-a22b-fcaea0680648",
    transition: "Collect",
    transitionId: "7feeab45-9310-4374-b98c-2d3db1e4ad0c",
    end: 55,
  },
] as const;

const [infeed, rinsing, filling, capping] = stages;

const parts = [
  "cabinet",
  "rinser",
  "filler",
  "capper",
  "bottle",
  "fill",
  "cap",
  "valve",
];

const sceneCode = (
  modelRoot: string,
) => `// Clock starts at one so every transition can read it.
const clock = places.Clock.count - 1;
const duration = parameters.bottles_per_hour > 0 ? 0.8 * 3600 / parameters.bottles_per_hour : 0;
const pitch = 2 * Math.PI / 50;
const capPitch = 2 * Math.PI / 12;
const infeedPitch = 1.264 / 9.5;
const bottles = places.Infeed.tokens
  .concat(places.Rinsing.tokens)
  .concat(places.Filling.tokens)
  .concat(places.Capping.tokens)
  .concat(places.Outfeed.tokens);

return (
  <Visualizer.Scene navigation="orbit" camera={[2.976, 5.107, 8.176]} target={[0, 1.05, 0]}
    models={{
${parts.map((part) => `      ${part}: ${JSON.stringify(`${modelRoot}/${part}.glb`)},`).join("\n")}
    }}
  >
    <box key="floor" position={[0, -0.05, 0]} size={[200, 0.1, 200]} color="#eef0f1" />
    <model name="cabinet" />
    <model key="rinser" name="rinser" position={[-1.45, 0, 0]} rotation={[0, -clock * pitch, 0]} move={{ duration: duration, ease: "linear" }} />
    <model key="filler" name="filler" position={[0.75, 0, 0]} rotation={[0, clock * pitch, 0]} move={{ duration: duration, ease: "linear" }} />
    <model key="capper" name="capper" position={[2.114, 0, 0]} rotation={[0, -clock * capPitch, 0]} move={{ duration: duration, ease: "linear" }} />
    {bottles.map((bottle) => {
      // Adjacent wheels share a tangent. The same id and admission stamp
      // give the same pose on either side of a transfer or a timeline jump.
      const age = clock - bottle.entered;
      const rinse = (${rinsing.end} - age) * pitch;
      const fill = Math.PI + (age - ${rinsing.end}) * pitch;
      const cap = Math.PI - (age - ${filling.end}) * capPitch;
      const x = age < ${infeed.end} ? -2.714 + age * infeedPitch
        : age < ${rinsing.end} ? -1.45 + 1.1 * Math.cos(rinse)
        : age < ${filling.end} ? 0.75 + 1.1 * Math.cos(fill)
        : age < ${capping.end} ? 2.114 + 0.264 * Math.cos(cap)
        : 2.114 + (age - ${capping.end}) * 0.12;
      const z = age < ${infeed.end} ? -1.1
        : age < ${rinsing.end} ? -1.1 * Math.sin(rinse)
        : age < ${filling.end} ? -1.1 * Math.sin(fill)
        : age < ${capping.end} ? -0.264 * Math.sin(cap) : -0.264;
      const level = Math.min(1, Math.max(0, (age - 24) / 20));
      const tip = age >= 24 && age <= 44 ? 0.206 : age === 49 ? 0.22 : 0.265;
      return (
        <group key={bottle.id} position={[x, 1.162, z]}
          enter={{ position: [-2.714 - infeedPitch, 1.162, -1.1], scale: [0, 0, 0], duration: duration, ease: "linear" }}
          move={{ duration: duration, ease: "linear" }}>
          <model name="bottle" />
          {level > 0 && <model name="fill" position={[0, 0.006, 0]} scale={[1, level, 1]} />}
          {age >= 49 && <model name="cap" position={[0, 0.206, 0]} />}
          {age >= ${infeed.end} && age < ${capping.end} && <model name="valve" position={[0, tip, 0]} />}
        </group>
      );
    })}
  </Visualizer.Scene>
);`;

export const petBottlingLineNet = (modelRoot: string): SDCPN => ({
  description:
    "The rotary block of a 500 ml PET line. Each index admits one empty bottle and advances all the others through rinsing, filling and capping. The nominal rate assumes a steady supply and a clear exit. The wheel layout and motion are illustrative.",
  types: [
    {
      id: bottleType,
      name: "Bottle",
      iconSlug: "square",
      displayColor: "#437877",
      elements: [
        {
          id: "894b7460-2a5c-4f00-b5f3-8983e7ab029f",
          name: "id",
          type: "uuid",
        },
        {
          id: "0dadf9ce-1a6e-4ec5-92e1-91f441bffca2",
          name: "entered",
          type: "integer",
        },
      ],
    },
  ],
  parameters: [
    {
      id: "2abc54ee-e094-4d48-b428-19d44ee89700",
      name: "bottles_per_hour",
      title: "Bottles per hour",
      type: "real",
      defaultValue: "24000",
    },
  ],
  places: [
    {
      id: clock,
      name: "Clock",
      description: "One plus the number of indexes since startup.",
      colorId: null,
      dynamicsEnabled: false,
      x: 1200,
      y: -300,
    },
    ...stages.map((stage, index) => ({
      id: stage.id,
      name: stage.place,
      colorId: bottleType,
      dynamicsEnabled: false,
      x: 240 + 480 * index,
      y: 0,
    })),
  ],
  transitions: [
    {
      id: "aa13dcc2-8616-481f-b177-80cc3cffb5d3",
      name: "Index",
      inputArcs: [readClock],
      outputArcs: [
        { placeId: clock, weight: 1 },
        { placeId: infeed.id, weight: 1 },
      ],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.bottles_per_hour / 3600;",
      transitionKernelCode:
        "return { Infeed: [{ entered: input.Clock.count }] };",
      x: 0,
      y: 0,
    },
    ...stages.map((stage, index): SDCPN["transitions"][number] => {
      const next = stages[index + 1];
      const token = `input.${stage.place}[0]`;
      return {
        id: stage.transitionId,
        name: stage.transition,
        inputArcs: [
          { placeId: stage.id, weight: 1, type: "standard" },
          readClock,
        ],
        outputArcs: next ? [{ placeId: next.id, weight: 1 }] : [],
        lambdaType: "predicate",
        lambdaCode: `return input.Clock.count - 1 - ${token}.entered >= ${stage.end};`,
        transitionKernelCode: next
          ? `return { ${next.place}: [{ id: ${token}.id, entered: ${token}.entered }] };`
          : "",
        x: 480 * (index + 1),
        y: 0,
      };
    }),
  ],
  scenarios: [
    {
      id: "033430eb-4bd9-4d02-9f62-44d9a9075b25",
      name: "Startup",
      title: "Start empty",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: {
        type: "adhoc",
        content: {
          variables: [],
          netParameters: [],
          places: {
            [clock]: {
              kind: "uncoloured",
              count: { expression: "1", optimize: null },
            },
          },
        },
      },
    },
  ],
  differentialEquations: [],
  metrics: [],
  visualizers: [
    {
      id: "4781c6cd-f0d6-40a2-8dae-cfe4630a0c6d",
      name: "RotaryFiller",
      title: "Rotary filler",
      plugin: "hash.animated-scene",
      code: sceneCode(modelRoot),
    },
  ],
});
