import type {
  AdHocPlaceState,
  Scenario,
  SDCPN,
} from "@hashintel/petrinaut-core";

/**
 * The Animated Factory Line: a timed net with no dynamics, whose tokens keep
 * an `id` from the dock they arrive on to the crate they leave in.
 *
 * A blank is delivered, stamped by the press, carried by the conveyor to the
 * paint booth, painted blue or amber, dried, then inspected: approved parts
 * are packed three to a crate and crates leave two to a truck, rejected ones
 * go to the scrap bin. Every place but the count of what was shipped has a
 * capacity, so a full place holds back the machine that feeds it.
 *
 * Its visualizer is drawn by the Animated 3D scene plugin
 * (`plugins/optional/animated-scene-plugin.ts`): each part is an element
 * keyed by its token's `id`, which is what makes it travel when a transition
 * moves the token to another place.
 */

const placeIds = {
  inbound: "17229f0b-1251-49fe-b86e-13d9a022745e",
  pressing: "2f80b3b4-ac9f-413d-a145-4dd7f10a3063",
  conveyor: "01f85682-4962-4722-a383-61bb63da0407",
  painting: "a9a7f9b7-1613-471e-94d7-e742a5920a6b",
  drying: "f54fe7f5-7ef6-446d-8745-904e023d8398",
  approved: "0b5a1f22-d436-4cd7-8ac7-5a70fce7d4d9",
  scrap: "2231a86e-29c2-47f5-9104-e48622548486",
  crates: "02f2149b-efb2-4de8-97d1-3c4f186a8ed4",
  bay: "ebc618c1-e660-4031-abfe-b27d22b4666f",
  shipped: "ba977419-3ad1-4196-8bf8-e4f75ea95a8e",
} as const;

const typeIds = {
  part: "40a62332-790d-4297-a594-67eb8d555b67",
  crate: "2de0df2c-81cd-4d41-821e-f17c91606a6d",
  truck: "28d80bfd-71b1-44dd-8f29-57caa92c5267",
} as const;

const parameterIds = {
  deliveryRate: "da1e3b6a-8f52-4c83-ba03-825d49b24de0",
  stampRate: "72f0368d-4947-40ed-a54a-e400ace4f564",
  paintRate: "fb084817-f121-4faa-b499-3e372403f3a8",
  blueShare: "2b7ae3db-9917-43a4-aafe-a3f45c5d5412",
  inspectionRate: "35e28009-d4ad-4109-a99f-c2c96457fe6c",
  rejectShare: "c075579c-9c49-4793-8d0f-c98717739a68",
  truckRate: "2b729969-27e5-4d16-9877-c69493f464f6",
} as const;

/** The column and the row of a node on the canvas, in the editor's grid. */
const at = (column: number, row: number) => ({ x: column * 240, y: row * 75 });

/** A kernel that moves the part of `from` to `to`, as it is or with a finish. */
const carry = (from: string, to: string, finish?: string): string =>
  `const part = input.${from}[0];
return {
  ${to}: [{ id: part.id, finish: ${finish ? `"${finish}"` : "part.finish"} }],
};`;

/**
 * The scene. It reads like a 3D scene of the editor, with three more
 * attributes on the elements that have a `key`: `move`, `enter` and `exit`.
 */
const sceneCode = `// A factory floor. Each part is drawn with its token's id as its key, so a
// part that a transition moves to another place travels there.

const steel = "#cbd5e1";
const blue = "#3b82f6";
const amber = "#f59e0b";
const table = "#f8fafc";
const belt = "#94a3b8";
const machine = "#64748b";
const tool = "#f97316";
const wood = "#d6b88a";
const ink = "#475569";

// Where the parts of each place lie: the first one, the step from one to the
// next, and how high a part is carried on its way there.
const stations = [
  { parts: places.Inbound.tokens, x: -3.7, y: 0.94, z: -2.4, dx: -0.85, dy: 0, lift: 0 },
  { parts: places.Pressing.tokens, x: -2.3, y: 0.94, z: -2.4, dx: 0, dy: 0, lift: 0 },
  { parts: places.Conveyor.tokens, x: 1.1, y: 0.94, z: -2.4, dx: -0.85, dy: 0, lift: 0 },
  { parts: places.Painting.tokens, x: 2.7, y: 0.94, z: -2.4, dx: 0, dy: 0, lift: 0 },
  { parts: places.Drying.tokens, x: 6.2, y: 0.94, z: -2.4, dx: -0.85, dy: 0, lift: 0 },
  { parts: places.Approved.tokens, x: 2.2, y: 0.94, z: 2.4, dx: 0.85, dy: 0, lift: 1.4 },
  { parts: places.Scrap.tokens, x: 6.6, y: 0.14, z: 2.4, dx: 0, dy: 0.3, lift: 1.4 },
];

const pressing = places.Pressing.count > 0;
const painting = places.Painting.count > 0;

return (
  <Animated.Scene projection="orthographic" navigation="orbit" backgroundColor="#f8fafc">
    {/* The hall. The view is fitted to what has no key, so it stays still. */}
    <box position={[0, -0.1, 0]} size={[16.8, 0.2, 9]} color="#dde4ed" />
    <box position={[0, 1.4, -4.4]} size={[16.8, 2.8, 0.2]} color="#f1f5f9" />

    {/* Back row: the inbound dock, the press, the conveyor, the paint booth, the drying rack. */}
    <box position={[-4.975, 0.4, -2.4]} size={[3.6, 0.76, 0.9]} color={table} />
    <box position={[-4.975, 0.78, -2.4]} size={[3.6, 0.04, 0.7]} color={belt} />
    <box position={[-2.3, 0.4, -2.4]} size={[1.3, 0.8, 1.3]} color={machine} />
    <box position={[-2.3, 1.6, -3.15]} size={[1.3, 3.2, 0.2]} color={machine} />
    <box position={[-2.3, 2.95, -2.6]} size={[1.3, 0.5, 1.3]} color={machine} />
    <cylinder position={[-2.3, 2.3, -2.4]} radius={0.14} height={0.8} color="#334155" />
    <box position={[0.25, 0.4, -2.4]} size={[2.75, 0.76, 0.9]} color={table} />
    <box position={[0.25, 0.78, -2.4]} size={[2.75, 0.04, 0.7]} color={belt} />
    <box position={[2.7, 0.4, -2.4]} size={[1.5, 0.8, 1.5]} color={machine} />
    <box position={[2.7, 1.65, -2.4]} size={[1.5, 1.7, 1.5]} color="#7dd3fc" opacity={0.22} />
    <box position={[5.35, 0.4, -2.4]} size={[2.75, 0.76, 0.9]} color={table} />
    <box position={[5.35, 0.78, -2.4]} size={[2.75, 0.04, 0.7]} color={belt} />

    {/* The inspection gantry over the head of the rack. */}
    <box position={[6.2, 1.4, -3.1]} size={[0.14, 2.8, 0.14]} color={machine} />
    <box position={[6.2, 2.73, -2.6]} size={[0.14, 0.14, 1.14]} color={machine} />

    {/* Front row: the scrap bin, the approved parts, the packing table, the dock, the truck bay. */}
    <box position={[6.6, 0.6, 2.4]} size={[1.1, 1.2, 1.1]} color="#fca5a5" opacity={0.3} />
    <box position={[3.475, 0.4, 2.4]} size={[3.6, 0.76, 0.9]} color={table} />
    <box position={[3.475, 0.78, 2.4]} size={[3.6, 0.04, 0.7]} color={belt} />
    <box position={[0.6, 0.4, 2.4]} size={[1.3, 0.8, 1.3]} color={machine} />
    <box position={[0.6, 1.15, 2.4]} size={[0.9, 0.7, 0.9]} color={wood} opacity={0.45} />
    <box position={[-2.2, 0.01, 2.4]} size={[3.5, 0.02, 1.5]} color="#fde68a" />
    <box position={[-6.1, 0.01, 2.4]} size={[4, 0.02, 2.4]} color="#cbd5e1" />

    {/* What the machines move. A key makes each one glide to its new place. */}
    <box
      key="press-head"
      position={[-2.3, pressing ? 1.58 : 2.15, -2.4]}
      size={[1, 1, 0.9]}
      color={tool}
      move={{ duration: 0.2, ease: "in", on: { LoadPress: { delay: 0.45 } } }}
    />
    <cone
      key="spray-nozzle"
      position={[2.7, painting ? 1.6 : 2.2, -2.4]}
      rotation={[Math.PI, 0, 0]}
      radius={0.22}
      height={0.4}
      color={painting ? "#f8fafc" : tool}
      move={{ duration: 0.3, on: { LoadBooth: { delay: 0.4 } } }}
    />
    <sphere
      key="inspection-lamp"
      position={[6.2, 2.5, -2.4]}
      radius={0.2}
      color={places.Drying.count > 0 ? "#22d3ee" : belt}
      move={{ duration: 0.3 }}
    />

    {/* The parts. One element draws them all, from the table above. */}
    {stations.map((station) =>
      station.parts.map((part, index) => (
        <box
          key={part.id}
          position={[
            station.x + index * station.dx,
            station.y + index * station.dy,
            station.z,
          ]}
          size={[0.7, 0.28, 0.55]}
          color={part.finish === "blue" ? blue : part.finish === "amber" ? amber : steel}
          move={{
            duration: 0.6,
            arc: station.lift,
            on: {
              Stamp: { delay: 0.2 },
              Pack: { arc: 0 },
              ClearScrap: { arc: 0 },
            },
          }}
          enter={{ position: [-7.6, 0.94, -2.4], opacity: 0, duration: 0.7, ease: "out" }}
          exit={{
            opacity: 0,
            duration: 0.4,
            on: { Pack: { position: [0.6, 1.2, 2.4], scale: 0.5, opacity: 1, duration: 0.5 } },
          }}
        />
      )),
    )}

    {/* A crate comes out of the packing table, and leaves into the truck. */}
    {places.Crates.tokens.map((crate, index) => (
      <group
        key={crate.id}
        position={[-3.3 + index * 1.1, 0.45, 2.4]}
        move={{ duration: 0.5 }}
        enter={{ position: [0.6, 1.2, 2.4], scale: 0.4, duration: 0.7, arc: 0.6 }}
        exit={{ position: [-5.5, 1.2, 2.4], scale: 0.8, duration: 0.7 }}
      >
        <box size={0.9} color={wood} />
        <box position={[0, 0.18, 0]} size={[0.93, 0.18, 0.93]} color={crate.blue > 1 ? blue : amber} />
      </group>
    ))}

    {/* A truck backs up to the dock, and drives off once it is loaded. */}
    {places.Bay.tokens.map((truck) => (
      <group
        key={truck.id}
        position={[-5.6, 0, 2.4]}
        enter={{ position: [-22, 0, 2.4], duration: 1.6, ease: "out" }}
        exit={{ position: [-22, 0, 2.4], delay: 0.9, duration: 1.6, ease: "in" }}
      >
        <box position={[0.1, 1.25, 0]} size={[2.4, 1.7, 1.7]} color="#ffffff" />
        <box position={[-1.65, 0.95, 0]} size={[0.9, 1.3, 1.6]} color="#0ea5e9" />
        <cylinder position={[0.7, 0.32, 0.8]} rotation={[Math.PI / 2, 0, 0]} radius={0.32} height={0.25} color="#1e293b" />
        <cylinder position={[0.7, 0.32, -0.8]} rotation={[Math.PI / 2, 0, 0]} radius={0.32} height={0.25} color="#1e293b" />
        <cylinder position={[-1.5, 0.32, 0.8]} rotation={[Math.PI / 2, 0, 0]} radius={0.32} height={0.25} color="#1e293b" />
        <cylinder position={[-1.5, 0.32, -0.8]} rotation={[Math.PI / 2, 0, 0]} radius={0.32} height={0.25} color="#1e293b" />
      </group>
    ))}

    <label position={[-4.975, 1.6, -2.4]} color={ink} fontSize={12}>Inbound {places.Inbound.count}</label>
    <label position={[-2.3, 3.75, -2.4]} color={ink} fontSize={12}>Press</label>
    <label position={[0.25, 1.6, -2.4]} color={ink} fontSize={12}>Conveyor {places.Conveyor.count}</label>
    <label position={[2.7, 2.9, -2.4]} color={ink} fontSize={12}>Paint</label>
    <label position={[4.9, 1.6, -2.4]} color={ink} fontSize={12}>Drying {places.Drying.count}</label>
    <label position={[6.6, 1.7, 2.4]} color={ink} fontSize={12}>Scrap {places.Scrap.count}</label>
    <label position={[3.475, 1.6, 2.4]} color={ink} fontSize={12}>Approved {places.Approved.count}</label>
    <label position={[0.6, 2, 2.4]} color={ink} fontSize={12}>Packing</label>
    <label position={[-2.2, 1.4, 2.4]} color={ink} fontSize={12}>Crates {places.Crates.count}</label>
    <label position={[-5.6, 2.7, 2.4]} color={ink} fontSize={12}>Shipped {places.Shipped.count}</label>
  </Animated.Scene>
);
`;

/**
 * The tokens a place starts with, as the scenario's form holds them: one row
 * per token, one expression per dimension of the place's type.
 */
const startsWith = (...rows: string[][]): AdHocPlaceState => ({
  kind: "coloured",
  variables: [],
  rows: rows.map((cells) => ({
    kind: "fixed",
    cells: cells.map((expression) => ({ expression, optimize: null })),
  })),
  sharedColumns: {},
});

/** A part on the floor when the shift is under way: its id, then its finish. */
const part = (id: string, finish: "raw" | "blue" | "amber") => [
  JSON.stringify(id),
  JSON.stringify(finish),
];

const shiftUnderWay: Scenario = {
  id: "2b518a52-e8fb-4a70-b170-ab26f05cf9ba",
  name: "ShiftUnderWay",
  title: "Shift under way",
  description:
    "Starts with parts at every stage of the line, a crate on the dock and a truck in the bay, so the first firings move something at once.",
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: {
    type: "adhoc",
    content: {
      variables: [],
      netParameters: [],
      places: {
        [placeIds.inbound]: startsWith(
          part("ba18fe91-efe2-4bcd-8354-f166209e2e20", "raw"),
          part("74ba0a5c-327d-449e-9b2b-aebd6beaef3f", "raw"),
          part("eea633c4-132b-43a1-bfcc-21857827d02e", "raw"),
        ),
        [placeIds.conveyor]: startsWith(
          part("9dfc7174-0ff1-4683-9819-f956094e53ab", "raw"),
          part("bf4b1562-f4e0-4fca-9246-b3092fb0cba9", "raw"),
        ),
        [placeIds.drying]: startsWith(
          part("4d88063a-76af-40bc-9b61-8fc5eb2aac2f", "blue"),
          part("89c91db4-7eef-43c8-804b-e139ca4c4363", "amber"),
        ),
        [placeIds.approved]: startsWith(
          part("d29d0203-054b-46d7-9b4b-10fcf52c7c35", "amber"),
          part("09044bd3-ab73-4e26-9c92-94388b2f294f", "blue"),
        ),
        // A crate that holds two blue parts, and a truck.
        [placeIds.crates]: startsWith([
          JSON.stringify("2000979f-104b-4924-9168-a7c3f51cf4d9"),
          "2",
        ]),
        [placeIds.bay]: startsWith([
          JSON.stringify("354ab921-60fc-480e-94db-e376079c7a1a"),
        ]),
      },
    },
  },
};

export const factoryLineNet = (): SDCPN => ({
  description:
    "A factory line in simulated time. Blanks are delivered, stamped, painted blue or amber, dried and inspected; approved parts are packed three to a crate, crates leave two to a truck, and rejected parts go to the scrap bin. Each part keeps its `id` from one place to the next, which the visualizer uses to move it across the floor.",
  places: [
    {
      id: placeIds.inbound,
      name: "Inbound",
      description:
        "Blanks waiting on the inbound dock. Deliver stops while it is full.",
      colorId: typeIds.part,
      dynamicsEnabled: false,
      capacity: 4,
      showAsInitialState: true,
      ...at(1, 0),
    },
    {
      id: placeIds.pressing,
      name: "Pressing",
      description: "The blank under the press, which stamps one at a time.",
      colorId: typeIds.part,
      dynamicsEnabled: false,
      capacity: 1,
      ...at(3, 0),
    },
    {
      id: placeIds.conveyor,
      name: "Conveyor",
      description: "Stamped parts on the conveyor to the paint booth.",
      colorId: typeIds.part,
      dynamicsEnabled: false,
      capacity: 3,
      ...at(5, 0),
    },
    {
      id: placeIds.painting,
      name: "Painting",
      description: "The part in the paint booth, which paints one at a time.",
      colorId: typeIds.part,
      dynamicsEnabled: false,
      capacity: 1,
      ...at(7, 0),
    },
    {
      id: placeIds.drying,
      name: "Drying",
      description:
        "Painted parts on the drying rack. The one at its head is inspected next.",
      colorId: typeIds.part,
      dynamicsEnabled: false,
      capacity: 3,
      ...at(9, 0),
    },
    {
      id: placeIds.approved,
      name: "Approved",
      description: "Parts that passed inspection, waiting to be packed.",
      colorId: typeIds.part,
      dynamicsEnabled: false,
      capacity: 4,
      ...at(8, 6),
    },
    {
      id: placeIds.scrap,
      name: "Scrap",
      description: "Rejected parts in the scrap bin, cleared three at a time.",
      colorId: typeIds.part,
      dynamicsEnabled: false,
      capacity: 4,
      ...at(10, 6),
    },
    {
      id: placeIds.crates,
      name: "Crates",
      description: "Packed crates on the shipping dock.",
      colorId: typeIds.crate,
      dynamicsEnabled: false,
      capacity: 3,
      ...at(6, 6),
    },
    {
      id: placeIds.bay,
      name: "Bay",
      description: "The truck at the loading bay, which holds one.",
      colorId: typeIds.truck,
      dynamicsEnabled: false,
      capacity: 1,
      ...at(5, 9),
    },
    {
      id: placeIds.shipped,
      name: "Shipped",
      description: "The crates that have left, as a count.",
      colorId: null,
      dynamicsEnabled: false,
      ...at(3, 6),
    },
  ],
  transitions: [
    {
      id: "324decf6-0768-4884-af38-c836095ca071",
      name: "Deliver",
      description: "A blank arrives on the inbound dock, with a new id.",
      inputArcs: [],
      outputArcs: [{ placeId: placeIds.inbound, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.delivery_rate;",
      transitionKernelCode: `// The id is left out, so the blank gets a new one.
return {
  Inbound: [{ finish: "raw" }],
};`,
      ...at(0, 0),
    },
    {
      id: "e32c54dd-5f12-4703-8e1e-0994e8cef001",
      name: "LoadPress",
      description: "The press takes the next blank when it is free.",
      inputArcs: [{ placeId: placeIds.inbound, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: placeIds.pressing, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode:
        "// Loading takes a quarter of a second on average.\nreturn 4;",
      transitionKernelCode: carry("Inbound", "Pressing"),
      ...at(2, 0),
    },
    {
      id: "8868095d-9602-4537-80b3-9e133642b48a",
      name: "Stamp",
      description: "The press finishes a part and puts it on the conveyor.",
      inputArcs: [{ placeId: placeIds.pressing, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: placeIds.conveyor, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.stamp_rate;",
      transitionKernelCode: carry("Pressing", "Conveyor"),
      ...at(4, 0),
    },
    {
      id: "21fa05f4-7c51-4e34-9c7e-b4a227eefaf0",
      name: "LoadBooth",
      description: "The paint booth takes the next part when it is free.",
      inputArcs: [{ placeId: placeIds.conveyor, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: placeIds.painting, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return 4;",
      transitionKernelCode: carry("Conveyor", "Painting"),
      ...at(6, 0),
    },
    {
      id: "ddb0c033-5a6a-4a71-8b57-889e3e71c83b",
      name: "PaintBlue",
      description: "The booth paints the part blue.",
      inputArcs: [{ placeId: placeIds.painting, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: placeIds.drying, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.paint_rate * parameters.blue_share;",
      transitionKernelCode: carry("Painting", "Drying", "blue"),
      ...at(8, -1),
    },
    {
      id: "a0c19407-fa4c-40a3-95b1-c7144c300341",
      name: "PaintAmber",
      description: "The booth paints the part amber.",
      inputArcs: [{ placeId: placeIds.painting, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: placeIds.drying, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.paint_rate * (1 - parameters.blue_share);",
      transitionKernelCode: carry("Painting", "Drying", "amber"),
      ...at(8, 1),
    },
    {
      id: "a26c9786-76db-47b5-8d67-b19ecb426d3d",
      name: "Approve",
      description: "The part at the head of the rack passes inspection.",
      inputArcs: [{ placeId: placeIds.drying, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: placeIds.approved, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode:
        "return parameters.inspection_rate * (1 - parameters.reject_share);",
      transitionKernelCode: carry("Drying", "Approved"),
      ...at(9, 3),
    },
    {
      id: "ecbe7e26-53b6-41c5-aa82-1c814995f7ab",
      name: "Reject",
      description: "The part at the head of the rack fails inspection.",
      inputArcs: [{ placeId: placeIds.drying, weight: 1, type: "standard" }],
      outputArcs: [{ placeId: placeIds.scrap, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode:
        "return parameters.inspection_rate * parameters.reject_share;",
      transitionKernelCode: carry("Drying", "Scrap"),
      ...at(10, 3),
    },
    {
      id: "f37bd9a7-d39e-4042-a2b0-fbc97f45077e",
      name: "Pack",
      description: "Three approved parts go into a crate, which gets a new id.",
      inputArcs: [{ placeId: placeIds.approved, weight: 3, type: "standard" }],
      outputArcs: [{ placeId: placeIds.crates, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return 2;",
      transitionKernelCode: `// A crate remembers how many of its three parts are blue.
const parts = input.Approved;
const blue_parts =
  (parts[0].finish === "blue" ? 1 : 0) +
  (parts[1].finish === "blue" ? 1 : 0) +
  (parts[2].finish === "blue" ? 1 : 0);
return {
  Crates: [{ blue: blue_parts }],
};`,
      ...at(7, 6),
    },
    {
      id: "1aff92a4-7f29-4ea0-8487-282f09b7405e",
      name: "TruckArrives",
      description: "A truck backs up to the loading bay when it is empty.",
      inputArcs: [],
      outputArcs: [{ placeId: placeIds.bay, weight: 1 }],
      lambdaType: "stochastic",
      lambdaCode: "return parameters.truck_rate;",
      transitionKernelCode: `// A truck is its id and nothing more.
return {
  Bay: [{}],
};`,
      ...at(6, 9),
    },
    {
      id: "637f1813-80b7-4c8d-b709-22c85367bcae",
      name: "Ship",
      description: "Two crates leave with the truck in the bay.",
      inputArcs: [
        { placeId: placeIds.crates, weight: 2, type: "standard" },
        { placeId: placeIds.bay, weight: 1, type: "standard" },
      ],
      outputArcs: [{ placeId: placeIds.shipped, weight: 2 }],
      lambdaType: "stochastic",
      lambdaCode: "return 1.5;",
      transitionKernelCode: "",
      ...at(4, 6),
    },
    {
      id: "6de25735-89f9-4e23-8bd2-cfc6296202e8",
      name: "ClearScrap",
      description: "The scrap bin is emptied of three parts.",
      inputArcs: [{ placeId: placeIds.scrap, weight: 3, type: "standard" }],
      outputArcs: [],
      lambdaType: "stochastic",
      lambdaCode: "return 1;",
      transitionKernelCode: "",
      ...at(10, 9),
    },
  ],
  types: [
    {
      id: typeIds.part,
      name: "Part",
      description:
        "One part on the line. `id` stays the same from the dock to the crate, and `finish` is `raw` until the booth paints the part `blue` or `amber`.",
      iconSlug: "square",
      displayColor: "#3b82f6",
      elements: [
        {
          id: "f1a5d26d-73c3-4485-ab30-e3500f2f0343",
          name: "id",
          type: "uuid",
        },
        {
          id: "977e4807-cb9e-4eb4-8a78-0a90d6c842ca",
          name: "finish",
          type: "string",
        },
      ],
    },
    {
      id: typeIds.crate,
      name: "Crate",
      description: "A crate of three parts, with how many of them are blue.",
      iconSlug: "square",
      displayColor: "#d6b88a",
      elements: [
        {
          id: "7877c38d-2260-4aec-b9ab-842b810a4e59",
          name: "id",
          type: "uuid",
        },
        {
          id: "97036db8-c2c3-4f15-9c71-0e1b292e583a",
          name: "blue",
          type: "integer",
        },
      ],
    },
    {
      id: typeIds.truck,
      name: "Truck",
      description: "A truck at the loading bay.",
      iconSlug: "square",
      displayColor: "#0ea5e9",
      elements: [
        {
          id: "ed87cdbd-f668-4d94-8245-4a2893cd4bc7",
          name: "id",
          type: "uuid",
        },
      ],
    },
  ],
  differentialEquations: [],
  parameters: [
    {
      id: parameterIds.deliveryRate,
      name: "delivery_rate",
      title: "Deliveries per second",
      type: "real",
      defaultValue: "0.6",
    },
    {
      id: parameterIds.stampRate,
      name: "stamp_rate",
      title: "Parts stamped per second",
      type: "real",
      defaultValue: "1.4",
    },
    {
      id: parameterIds.paintRate,
      name: "paint_rate",
      title: "Parts painted per second",
      type: "real",
      defaultValue: "1.2",
    },
    {
      id: parameterIds.blueShare,
      name: "blue_share",
      title: "Share of parts painted blue",
      type: "real",
      defaultValue: "0.5",
    },
    {
      id: parameterIds.inspectionRate,
      name: "inspection_rate",
      title: "Parts inspected per second",
      type: "real",
      defaultValue: "1.6",
    },
    {
      id: parameterIds.rejectShare,
      name: "reject_share",
      title: "Share of parts rejected",
      type: "real",
      defaultValue: "0.12",
    },
    {
      id: parameterIds.truckRate,
      name: "truck_rate",
      title: "Trucks per second",
      type: "real",
      defaultValue: "0.3",
    },
  ],
  metrics: [
    {
      id: "56126069-8985-4600-ba57-b667921974a8",
      name: "CratesShipped",
      title: "Crates shipped",
      description: "The crates that have left with a truck.",
      code: "return state.places.Shipped.count;",
    },
    {
      id: "b2d4cc22-a85a-459b-9955-a8edda697110",
      name: "PartsOnTheLine",
      title: "Parts on the line",
      description: "The parts between the inbound dock and the packing table.",
      code: `return (
  state.places.Inbound.count +
  state.places.Pressing.count +
  state.places.Conveyor.count +
  state.places.Painting.count +
  state.places.Drying.count +
  state.places.Approved.count
);`,
    },
  ],
  scenarios: [shiftUnderWay],
  visualizers: [
    {
      id: "eae2b8d9-52ba-451a-90de-2f4b5209adb2",
      name: "FactoryFloor",
      title: "Factory floor",
      plugin: "hash.animated-scene",
      code: sceneCode,
    },
  ],
});
