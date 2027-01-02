// Metres, Y up. Bottle origins sit on the deck. The bend has two equal,
// opposite circular arcs and tangent leads, 28 pitches from filler to inspector.
const point = (x: number, z = 0) => [
  Number(x.toFixed(7)),
  1.162,
  Number(z.toFixed(7)),
];
const straight = (start: number, count: number, spacing = 0.072) =>
  Array.from({ length: count }, (_, index) => point(start + spacing * index));
const bend = Array.from({ length: 28 }, (_, index) => {
  const distance = (Math.min(index, 27 - index) + 0.5) * 0.072;
  const radius = 3.063957979;
  const lead = 0.105359114;
  const angle = Math.max(0, distance - lead) / radius;
  const run = Math.min(distance, lead) + radius * Math.sin(angle);
  const rise = radius * (1 - Math.cos(angle));
  return index < 14
    ? point(25.75 + run, rise - 0.264)
    : point(27.74 - run, -rise);
});

// The feed screw spreads the straight pitch to the star-wheel pitch.
const labeller = Array.from({ length: 44 }, (_, index) => {
  const step = index - 9;
  const arc = Math.PI * 0.04;
  if (step < 0 || step > 25) {
    const distance = Math.max(-step, step - 25);
    const ramp = Math.min(distance, 6);
    const fraction = ramp / 6;
    const run =
      0.3 +
      arc * ramp -
      ((arc - 0.072) * ramp * ramp) / 12 +
      0.072 * (distance - ramp) +
      (0.6 - 3 * (arc + 0.072)) * fraction * fraction * (3 - 2 * fraction);
    return point(38.252 + (step < 0 ? -run : run));
  }
  const circle = (x: number, z: number, radius: number, angle: number) =>
    point(x + radius * Math.cos(angle), z + radius * Math.sin(angle));
  if (step < 5) return circle(37.952, 0.24, 0.24, ((step - 3) * Math.PI) / 6);
  if (step < 20)
    return circle(
      38.252,
      0.24 + Math.sqrt(0.27),
      0.36,
      (-(step + 1) * Math.PI) / 9,
    );
  return circle(38.552, 0.24, 0.24, ((step - 16) * Math.PI) / 6);
});

const transport = [
  ...bend,
  ...straight(27.776, 50),
  ...straight(31.376, 9, 0.0765),
];
// Leave one empty pitch between storage and the first discharge pocket.
const delivery = [...straight(35.048, 29), ...labeller];
const fillerParts = [
  "cabinet",
  "rinser",
  "filler",
  "capper",
  "bottle",
  "fill",
  "cap",
  "valve",
];
const lineParts = [
  "Transfer",
  "Straight",
  "Table",
  "Inspector",
  "RejectTray",
  "RejectFlag",
  "Pusher",
  "Coder",
  "Labeller",
  "Ready",
  "Stopped",
  "FillerReady",
  "FillerStopped",
  "Carousel",
  "Infeed",
  "Outfeed",
  "FeedScrew",
  "Ink",
  "Wrap",
];
const models = Object.fromEntries([
  ...fillerParts.map((name) => [name, `/models/pet-bottling-line/${name}.glb`]),
  ...lineParts.map((name) => [name, `/models/pet-labeller-outage/${name}.glb`]),
]);
const capped = `<model name="bottle" />
        <model name="fill" position={[0,0.006,0]} />
        <model name="cap" position={[0,0.206,0]} />`;

export const cellScene = `const made = places.Made.count;
const sent = places.Sent.count;
const stopped = places.Stopped.count > 0;
const spin = sent * Math.PI;
const transport = ${JSON.stringify(transport)};
const delivery = ${JSON.stringify(delivery)};
return <Visualizer.Scene navigation="orbit" camera={[37.096279,9.9933166,17.6231277]} target={[30.5,1,-0.5]} models={${JSON.stringify(models, null, 2)}}>
  <box position={[30,-0.01,0]} size={[200,0.02,200]} color="#d3d9dd" />
  {stopped && places.Space.count === 0 ? <model name="FillerStopped" position={[25.68,2.1415,1.96]} /> : <model name="FillerReady" position={[25.68,2.1415,1.96]} />}
  <model name="Transfer" position={[25.75,0,-0.264]} />
  <model name="Straight" position={[30.62,0,0]} />
  <model name="Straight" position={[36.38,0,0]} />
  <model name="Table" position={[33.5,0,0]} />
  <group position={[28.46,0,0]}>
    <model name="Inspector" />
    <model name="RejectTray" />
    <model name="RejectFlag" position={[0,1.188,0.55]} rotation={[Math.PI/2,0,0]} />
    <model name="Pusher" position={[0.036,1.268,-0.043]} />
  </group>
  <model name="Coder" position={[29.54,0,0]} />
  <group position={[38.252,0,0]}>
    <model name="Labeller" />
    {stopped ? <model name="Stopped" position={[-0.95,2.106,1.48]} /> : <model name="Ready" position={[-0.95,2.106,1.48]} />}
    <model key="carousel" name="Carousel" position={[0,1.162,0.7596152]} rotation={[0,spin/9,0]} move={{duration:0.09,ease:"linear"}} />
    <model key="inStar" name="Infeed" position={[-0.3,1.162,0.24]} rotation={[0,-spin/6,0]} move={{duration:0.09,ease:"linear"}} />
    <model key="outStar" name="Outfeed" position={[0.3,1.162,0.24]} rotation={[0,-spin/6,0]} move={{duration:0.09,ease:"linear"}} />
    <model name="FeedScrew" position={[-0.3,1.315,-0.087]} />
  </group>
  {places.Delivery.tokens.map((bottle) => {
    // A draw can combine multiple pitches or interrupt a previous move.
    // Index the entire train together, including the incoming bottles.
    const slot = sent - bottle.entered - 263;
    return <group key={bottle.id} position={delivery[slot]} move={{duration:0}}>
        {slot >= 51 && <model name="Wrap" />}
        ${capped}
        <model name="Ink" />
    </group>;
  })}
  {places.Transport.tokens.map((bottle) => {
    const slot = made - bottle.entered - 56;
    return <group key={bottle.id} position={transport[slot]} move={{duration:0.12,ease:"linear"}}>
        ${capped}
        {slot >= 55 && <model name="Ink" />}
    </group>;
  })}
  {places.Buffer.tokens.map((bottle) => {
    // A contiguous FIFO interval of at most 800 admissions cannot alias.
    // The inventory slot stays put when an older bottle leaves.
    const slot = (bottle.entered + 262) % 800;
    const row = Math.floor(slot / 20);
    const rank = slot % 20;
    const lane = rank % 2 === 0 ? -rank / 2 : (rank + 1) / 2;
    return <group key={bottle.id} position={[34.904-row*0.072,1.162,lane*0.072-0.036]} move={{duration:0}}>
        ${capped}
        <model name="Ink" />
    </group>;
  })}
  <group position={[23,0,0]}>
    <model name="cabinet" />
    <model key="rinser" name="rinser" position={[-1.45,0,0]} rotation={[0,-made*Math.PI/25,0]} move={{duration:0.12,ease:"linear"}} />
    <model key="filler" name="filler" position={[0.75,0,0]} rotation={[0,made*Math.PI/25,0]} move={{duration:0.12,ease:"linear"}} />
    <model key="capper" name="capper" position={[2.114,0,0]} rotation={[0,-made*Math.PI/6,0]} move={{duration:0.12,ease:"linear"}} />
    {places.Outfeed.tokens.map((bottle) => {
      const age = made - bottle.entered;
      const rinse = (22-age)*Math.PI/25;
      const fill = Math.PI+(age-22)*Math.PI/25;
      const cap = Math.PI-(age-47)*Math.PI/6;
      const x = age < 10 ? -2.714 + age*1.264/9.5 : age < 22 ? -1.45 + 1.1*Math.cos(rinse)
        : age < 47 ? 0.75 + 1.1*Math.cos(fill) : age < 50 ? 2.114 + 0.264*Math.cos(cap) : 2.114 + (age-50)*0.12;
      const z = age < 10 ? -1.1 : age < 22 ? -1.1*Math.sin(rinse)
        : age < 47 ? -1.1*Math.sin(fill) : age < 50 ? -0.264*Math.sin(cap) : -0.264;
      const tip = age >= 24 && age <= 44 ? 0.206 : age === 49 ? 0.22 : 0.265;
      return <group key={bottle.id} position={[x,1.162,z]} enter={{position:[-2.847,1.162,-1.1],scale:[0,0,0],duration:0.12,ease:"linear"}} move={{duration:0.12,ease:"linear"}}>
        <model name="bottle" />
        {age > 24 && <model name="fill" position={[0,0.006,0]} scale={[1,Math.min(1,(age-24)/20),1]} />}
        {age >= 49 && <model name="cap" position={[0,0.206,0]} />}
        {age >= 10 && age < 50 && <model name="valve" position={[0,tip,0]} />}
      </group>;
    })}
  </group>
</Visualizer.Scene>;`;
