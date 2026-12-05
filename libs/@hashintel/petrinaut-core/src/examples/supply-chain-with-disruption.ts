import type { SDCPN } from "../types/sdcpn";

/**
 * End-to-end supply chain spanning dual-sourced procurement, factory
 * production, and customer order fulfilment, with disruption and recovery
 * throughout. This is the most complex built-in example.
 *
 * Raw materials are ordered from a reliable/expensive Supplier A and a
 * low-cost/riskier Supplier B, each of which stochastically toggles between
 * Available and Down states. Inbound shipments (typed with `eta`, `risk_score`,
 * `source`, `cost`) count down via dynamics and are received or damaged. A
 * factory machine with `health`/`wear` converts materials into production
 * batches whose `quality` decays with wear; batches pass or fail QA. On the
 * demand side, customer orders age, convert to backorders, and are fulfilled
 * from stock or cancelled, with outbound shipments delivered or lost. Lead
 * times, processing times, and quality use `Distribution.Gaussian`; risk and
 * priority draws use `Distribution.Uniform`.
 *
 * Ships with five per-place SVG visualizers, nine metrics, and five scenarios
 * (balanced dual source, demand surge, supplier outage, low-cost sourcing,
 * resilience investment). Best explored via scenarios — see
 * `docs/examples.md` (Supply Chain with Disruption).
 */
export const supplyChainWithDisruption: {
  title: string;
  petriNetDefinition: SDCPN;
} = {
  title: "Supply Chain With Disruption",
  petriNetDefinition: {
    description:
      "End-to-end supply chain under disruption: two suppliers that can go down and recover feed inbound shipments to a factory whose machine wears out and breaks, while customer orders are fulfilled from stock, converted to backorders, cancelled, or delivered through a lossy outbound leg.",
    places: [
      {
        id: "SupplierAAvailable",
        description:
          "Reliable supplier A is operating and can take purchase orders; the token moves to SupplierADown during a disruption.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 405,
        y: 150,
      },
      {
        id: "SupplierADown",
        description:
          "Supplier A is disrupted and takes no orders until it recovers.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 960,
        y: 90,
      },
      {
        id: "SupplierBAvailable",
        description:
          "Low-cost supplier B is operating and can take purchase orders; cheaper than A but riskier and slower.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 405,
        y: 525,
      },
      {
        id: "SupplierBDown",
        description:
          "Supplier B is disrupted and takes no orders until it recovers.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 960,
        y: 585,
      },
      {
        id: "RawMaterials",
        description:
          "Warehouse stock of usable material from cleanly received inbound shipments, consumed by production batches.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 960,
        y: 285,
      },
      {
        id: "DamagedInbound",
        description:
          "Inbound shipments that arrived too damaged to use, written off on receipt.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 960,
        y: 435,
      },
      {
        id: "FinishedGoods",
        description:
          "Sellable stock: production batches that passed quality, waiting to fulfil open orders and backorders.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 2085,
        y: 435,
      },
      {
        id: "Scrap",
        description:
          "Production batches that failed the quality check and were scrapped.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 2085,
        y: 285,
      },
      {
        id: "Delivered",
        description:
          "Orders that completed the outbound leg and reached the customer.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 3765,
        y: 540,
      },
      {
        id: "Lost",
        description:
          "Outbound shipments lost or damaged in transit and never delivered.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 3765,
        y: 390,
      },
      {
        id: "Cancelled",
        description:
          "Backorders whose customers gave up waiting and cancelled.",
        colorId: null,
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 3195,
        y: 615,
      },
      {
        id: "InboundShipments",
        description:
          "Purchase orders in transit from a supplier. The ETA-countdown dynamics run each one down to arrival, where it is received cleanly or written off as damaged.",
        colorId: "Shipment",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "ShipmentETACountdown" }],
        visualizerCode: `// Inbound lanes: each shipment is a truck whose horizontal position shows
// how close it is to arriving (right edge = ETA 0). Blue = Supplier A,
// purple = Supplier B (decoded from the token's \`source\` field).

const maxEta = Math.max(1, parameters.max_eta_visual || 10);

return (
  <Visualizer.Svg backgroundColor="#eff6ff">
    <text x="18" y="26" fontSize="18" fontWeight="700" fill="#1e3a8a">
      Inbound lanes
    </text>

    <line
      x1="60"
      y1={height / 2}
      x2={width - 50}
      y2={height / 2}
      stroke="#93c5fd"
      strokeWidth="8"
      strokeLinecap="round"
    />

    {tokens.slice(0, 18).map((t, i) => {
      const x =
        60 +
        (1 - Math.min(maxEta, Math.max(0, t.eta)) / maxEta) * (width - 110);
      const y = height / 2 - 24 + (i % 3) * 24;
      const color = t.source < 1.5 ? "#2563eb" : "#7c3aed";

      return (
        <g key={i}>
          <rect
            x={x - 11}
            y={y - 8}
            width="22"
            height="16"
            rx="3"
            fill={color}
            opacity={0.9}
          />
          <circle cx={x - 6} cy={y + 10} r="3" fill="#0f172a" />
          <circle cx={x + 7} cy={y + 10} r="3" fill="#0f172a" />
        </g>
      );
    })}

    <text x="18" y={height - 18} fontSize="14" fill="#475569">
      {tokens.length} shipments moving toward dock
    </text>
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
        x: 405,
        y: 300,
      },
      {
        id: "WorkInProcess",
        description:
          "Batches on the factory floor. Dynamics count their remaining processing time down while quality decays; each finishes as a good batch or scrap.",
        colorId: "ProductionBatch",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "BatchProcessingCountdown" }],
        visualizerCode: `// Factory WIP: one card per in-process batch. The fill bar shows processing
// progress (toward completion) and the % label is current quality; the bar
// turns green when quality is above the minimum and red when it has decayed
// below it (i.e. the batch is heading for scrap).

const columns = Math.max(1, Math.floor((width - 48) / 68));
const rows = Math.max(1, Math.floor((height - 80) / 52));

const maxTime = Math.max(1, parameters.production_time_mean || 3);

return (
  <Visualizer.Svg backgroundColor="#f0fdf4">
    <text x="18" y="26" fontSize="18" fontWeight="700" fill="#14532d">
      Factory WIP
    </text>

    {tokens.slice(0, columns * rows).map((b, i) => {
      const progress =
        1 - Math.min(maxTime, Math.max(0, b.processing_left)) / maxTime;
      const x = 24 + (i % columns) * 68;
      const y = 46 + Math.floor(i / columns) * 52;
      const fill = b.quality >= parameters.min_quality ? "#22c55e" : "#ef4444";

      return (
        <g key={i}>
          <rect
            x={x}
            y={y}
            width="52"
            height="34"
            rx="6"
            fill="#dcfce7"
            stroke="#166534"
          />
          <rect
            x={x}
            y={y + 25}
            width={52 * progress}
            height="9"
            rx="3"
            fill={fill}
          />
          <text
            x={x + 26}
            y={y + 20}
            textAnchor="middle"
            fontSize="12"
            fill="#14532d"
          >
            {Math.round(b.quality * 100)}%
          </text>
        </g>
      );
    })}

    <text x="18" y={height - 18} fontSize="14" fill="#166534">
      {tokens.length} batches being processed
    </text>
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
        x: 1515,
        y: 300,
      },
      {
        id: "OpenOrders",
        description:
          "New customer orders awaiting same-day fulfilment from stock; those that outlive their promised lead time convert to backorders.",
        colorId: "CustomerOrder",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "OrderAging" }],
        visualizerCode: `// Customer queue: one dot per open order. Red = past its promised lead time
// (late), orange = on-time VIP, pale orange = on-time standard. The bottom
// bar grows with the queue length.

const columns = Math.max(1, Math.floor((width - 48) / 23));
const rows = Math.max(1, Math.floor((height - 100) / 34));

const urgent = tokens.filter((o) => o.age > o.promised_lead_time).length;

return (
  <Visualizer.Svg backgroundColor="#fff7ed">
    <text x="18" y="26" fontSize="18" fontWeight="700" fill="#9a3412">
      Customer queue
    </text>

    {tokens.slice(0, columns * rows).map((o, i) => {
      const x = 24 + (i % columns) * 23;
      const y = 48 + Math.floor(i / columns) * 34;
      const late = o.age > o.promised_lead_time;
      const fill = late ? "#dc2626" : o.priority > 0.5 ? "#f97316" : "#fdba74";

      return (
        <circle
          key={i}
          cx={x}
          cy={y}
          r="8"
          fill={fill}
          stroke="#7c2d12"
          strokeWidth="1"
        />
      );
    })}

    <text x="18" y={height - 36} fontSize="14" fill="#9a3412">
      {tokens.length} open orders · {urgent} late
    </text>

    <rect
      x="18"
      y={height - 25}
      width={Math.min(width - 36, tokens.length * 8)}
      height="10"
      rx="5"
      fill="#fb923c"
    />
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
        x: 2085,
        y: 585,
      },
      {
        id: "Backorders",
        description:
          "Orders that missed their promised lead time and now wait for replenished stock, at growing risk of cancellation as they age.",
        colorId: "CustomerOrder",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "OrderAging" }],
        visualizerCode: `// Backorder heat: one bar per backorder, taller the longer it has waited.
// Dark red bars are VIP orders. Tall bars signal customers about to cancel.

const maxAge = tokens.reduce((m, o) => Math.max(m, o.age), 0);

return (
  <Visualizer.Svg backgroundColor="#fef2f2">
    <text x="18" y="26" fontSize="18" fontWeight="700" fill="#991b1b">
      Backorder heat
    </text>

    {tokens.slice(0, Math.max(1, Math.floor((width - 44) / 16))).map((o, i) => {
      const h = Math.min(height - 70, 12 + o.age * 6);
      const x = 22 + i * 16;

      return (
        <rect
          key={i}
          x={x}
          y={height - 30 - h}
          width="11"
          height={h}
          rx="3"
          fill={o.priority > 0.5 ? "#7f1d1d" : "#ef4444"}
          opacity="0.85"
        />
      );
    })}

    <text x="18" y={height - 18} fontSize="14" fill="#991b1b">
      {tokens.length} waiting · oldest {maxAge.toFixed(1)} days
    </text>
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
        x: 2640,
        y: 585,
      },
      {
        id: "OutboundShipments",
        description:
          "Fulfilled orders on the last-mile leg to the customer; each arrives and is delivered, or is lost or damaged in transit.",
        colorId: "Shipment",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "ShipmentETACountdown" }],
        visualizerCode: `// Last-mile deliveries: outbound shipments (vans) move left-to-right as
// their ETA counts down to 0, at which point they are delivered (or lost).

const maxEta = Math.max(1, parameters.outbound_lead_time * 2 || 3);

return (
  <Visualizer.Svg backgroundColor="#f8fafc">
    <text x="18" y="26" fontSize="18" fontWeight="700" fill="#334155">
      Last-mile deliveries
    </text>

    <line
      x1="55"
      y1={height / 2}
      x2={width - 50}
      y2={height / 2}
      stroke="#cbd5e1"
      strokeWidth="7"
      strokeLinecap="round"
    />

    {tokens.slice(0, 20).map((t, i) => {
      const x =
        55 +
        (1 - Math.min(maxEta, Math.max(0, t.eta)) / maxEta) * (width - 105);
      const y = height / 2 - 15 + (i % 2) * 30;

      return (
        <g key={i}>
          <rect
            x={x - 10}
            y={y - 7}
            width="20"
            height="14"
            rx="3"
            fill="#0f766e"
          />
          <path d={\`M \${x + 12} \${y} l 13 -8 v 16 z\`} fill="#14b8a6" />
        </g>
      );
    })}

    <text x="18" y={height - 18} fontSize="14" fill="#475569">
      {tokens.length} customer shipments in transit
    </text>
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
        x: 3195,
        y: 420,
      },
      {
        id: "MachineUp",
        description:
          "The factory machine while operational. Its health and wear drift over time and gate whether production can start.",
        colorId: "FactoryMachine",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "MachineHealthDrift" }],
        visualizerCode: `const m = tokens[0] || { health: 0, wear: 1 };
const health = Math.max(0, Math.min(1, m.health));
const wear = Math.max(0, Math.min(1, m.wear));

return (
  <Visualizer.Svg backgroundColor="#f8fafc">
    <text x="18" y="26" fontSize="17" fontWeight="700" fill="#334155">
      Machine condition
    </text>

    <rect
      x="26"
      y={height * 0.4}
      width={width - 100}
      height="22"
      rx="11"
      fill="#e2e8f0"
    />
    <rect
      x="26"
      y={height * 0.4}
      width={(width - 100) * health}
      height="22"
      rx="11"
      fill={health > 0.5 ? "#22c55e" : "#f59e0b"}
    />
    <text x={width - 60} y={height * 0.4 + 17} fontSize="13" fill="#334155">
      health
    </text>

    <rect
      x="26"
      y={height * 0.7}
      width={width - 100}
      height="18"
      rx="9"
      fill="#e2e8f0"
    />
    <rect
      x="26"
      y={height * 0.7}
      width={(width - 100) * wear}
      height="18"
      rx="9"
      fill="#64748b"
    />
    <text x={width - 60} y={height * 0.7 + 14} fontSize="13" fill="#334155">
      wear
    </text>
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
        x: 960,
        y: 735,
      },
      {
        id: "MachineDown",
        description:
          "The factory machine while broken down, halting production until it is repaired.",
        colorId: "FactoryMachine",
        dynamicsEnabled: false,
        visualizerCode: ``,
        showAsInitialState: true,
        x: 405,
        y: 705,
      },
    ],
    transitions: [
      {
        id: "OrderFromReliableSupplierA",
        description:
          "While supplier A is available, places purchase orders that become inbound shipments with A's lead time, cost, and low damage risk.",
        inputArcs: [
          {
            placeId: "SupplierAAvailable",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "SupplierAAvailable",
            weight: 1,
          },
          {
            placeId: "InboundShipments",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Supplier A places orders at a constant configured rate (only while
// Supplier A is in the Available place, which gates this transition).
return parameters.supplier_a_order_rate;`,
        transitionKernelCode: `// Create one inbound Shipment token from Supplier A.
// Lead time is sampled from a Gaussian whose spread scales with the mean
// (a coefficient of variation), then clamped so the ETA is always positive.
const mean = Math.max(0.1, parameters.supplier_a_lead_time);
const sd = Math.max(0.01, mean * parameters.lead_time_cv);
const eta = Distribution.Gaussian(mean, sd).map(v => Math.max(0.1, v));
return {
  InboundShipments: [{
    eta,
    // risk_score in [0,1]; the multiplier makes A more or less reliable.
    risk_score: Distribution.Uniform(0, 1).map(v => Math.min(1, v * parameters.supplier_a_risk_multiplier)),
    source: 1, // 1 = Supplier A (used by the inbound visualizer for colour).
    cost: parameters.supplier_a_cost,
  }],
};`,
        x: 120,
        y: 180,
      },
      {
        id: "OrderFromLowCostSupplierB",
        description:
          "While supplier B is available, places purchase orders that become inbound shipments with B's cheaper cost but longer lead time and higher damage risk.",
        inputArcs: [
          {
            placeId: "SupplierBAvailable",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "SupplierBAvailable",
            weight: 1,
          },
          {
            placeId: "InboundShipments",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Low-cost Supplier B orders at its own rate while it is Available.
return parameters.supplier_b_order_rate;`,
        transitionKernelCode: `// Same shipment-creation logic as Supplier A, but with B's lead time,
// risk multiplier, and cost — typically cheaper but slower and riskier.
const mean = Math.max(0.1, parameters.supplier_b_lead_time);
const sd = Math.max(0.01, mean * parameters.lead_time_cv);
const eta = Distribution.Gaussian(mean, sd).map(v => Math.max(0.1, v));
return {
  InboundShipments: [{
    eta,
    risk_score: Distribution.Uniform(0, 1).map(v => Math.min(1, v * parameters.supplier_b_risk_multiplier)),
    source: 2, // 2 = Supplier B.
    cost: parameters.supplier_b_cost,
  }],
};`,
        x: 120,
        y: 525,
      },
      {
        id: "SupplierADisruption",
        description:
          "Supplier A randomly goes down, stopping its order flow until it recovers.",
        inputArcs: [
          {
            placeId: "SupplierAAvailable",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "SupplierADown",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Supplier A randomly becomes disrupted: this moves the Supplier A token
// from Available to Down, which then stops new Supplier A orders until it
// recovers. The rate is constant (a memoryless time-to-failure).
return parameters.supplier_a_disruption_rate;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 675,
        y: 150,
      },
      {
        id: "SupplierARecovers",
        description:
          "A disrupted supplier A comes back online and resumes taking orders.",
        inputArcs: [
          {
            placeId: "SupplierADown",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "SupplierAAvailable",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// A disrupted Supplier A recovers at this rate, returning to Available.
return parameters.supplier_a_repair_rate;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 120,
        y: 90,
      },
      {
        id: "SupplierBDisruption",
        description:
          "Supplier B randomly goes down, stopping its order flow until it recovers.",
        inputArcs: [
          {
            placeId: "SupplierBAvailable",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "SupplierBDown",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Supplier B disruption — same Available -> Down mechanism as Supplier A.
return parameters.supplier_b_disruption_rate;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 675,
        y: 585,
      },
      {
        id: "SupplierBRecovers",
        description:
          "A disrupted supplier B comes back online and resumes taking orders.",
        inputArcs: [
          {
            placeId: "SupplierBDown",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "SupplierBAvailable",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// A disrupted Supplier B recovers at this rate, returning to Available.
return parameters.supplier_b_repair_rate;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 1245,
        y: 195,
      },
      {
        id: "InboundShipmentReceived",
        description:
          "An arrived inbound shipment (ETA counted down to zero) whose damage risk is below the threshold is received into raw-materials stock.",
        inputArcs: [
          {
            placeId: "InboundShipments",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "RawMaterials",
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `// An inbound shipment is received cleanly once it has arrived (eta counted
// down to 0) AND its risk score is below the damage threshold. Higher-risk
// shipments instead fire the competing "damaged" transition below.
const shipment = input.InboundShipments[0];
return shipment.eta <= 0 && shipment.risk_score < parameters.inbound_damage_threshold;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 675,
        y: 285,
      },
      {
        id: "InboundShipmentDamaged",
        description:
          "The mutually exclusive receipt outcome: an arrived shipment at or above the damage threshold is written off instead of stocked.",
        inputArcs: [
          {
            placeId: "InboundShipments",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "DamagedInbound",
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `// The mutually-exclusive partner of "received": an arrived shipment whose
// risk score is at or above the threshold is scrapped as damaged inbound.
const shipment = input.InboundShipments[0];
return shipment.eta <= 0 && shipment.risk_score >= parameters.inbound_damage_threshold;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 675,
        y: 435,
      },
      {
        id: "StartProductionBatch",
        description:
          "Consumes raw material on a sufficiently healthy machine to start a work-in-process batch, adding wear to the machine and inheriting quality from its condition.",
        inputArcs: [
          {
            placeId: "RawMaterials",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "MachineUp",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "MachineUp",
            weight: 1,
          },
          {
            placeId: "WorkInProcess",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Production only starts when the machine is healthy enough; below the
// minimum-health threshold the rate is 0, so a worn machine effectively
// stalls the line until it is repaired or maintained.
const machine = input.MachineUp[0];
return machine.health >= parameters.min_machine_health ? parameters.production_rate : 0;`,
        transitionKernelCode: `// Consume raw material + the machine, and emit a new WorkInProcess batch
// while returning the (now slightly more worn) machine to MachineUp.
const machine = input.MachineUp[0];
// Remaining processing time for the batch, sampled and floored at 0.25.
const processing = Distribution.Gaussian(parameters.production_time_mean, parameters.production_time_sd).map(v => Math.max(0.25, v));
// Each batch adds wear and removes a little health from the machine.
const wear = Math.min(1, machine.wear + parameters.wear_per_pallet);
const health = Math.max(0, machine.health - parameters.wear_per_pallet * 0.5);
return {
  MachineUp: [{ health, wear }],
  WorkInProcess: [{
    processing_left: processing,
    // Starting quality degrades as the machine wears; clamped to [0, 1].
    quality: Distribution.Gaussian(0.96 - wear * parameters.wear_quality_penalty, 0.06).map(q => Math.max(0, Math.min(1, q))),
    source_mix: 0.5,
    cost: parameters.production_unit_cost + wear * parameters.wear_cost_penalty,
  }],
};`,
        x: 1245,
        y: 300,
      },
      {
        id: "BatchPassesQuality",
        description:
          "A batch whose processing is complete and whose quality is at or above the minimum becomes finished goods.",
        inputArcs: [
          {
            placeId: "WorkInProcess",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "FinishedGoods",
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `// A batch becomes a finished good once processing is complete AND its
// (wear- and decay-affected) quality still meets the minimum standard.
const batch = input.WorkInProcess[0];
return batch.processing_left <= 0 && batch.quality >= parameters.min_quality;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 1800,
        y: 435,
      },
      {
        id: "BatchFailsQuality",
        description:
          "The competing outcome: a completed batch below the minimum quality is scrapped.",
        inputArcs: [
          {
            placeId: "WorkInProcess",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Scrap",
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `// The competing outcome to "passes quality": a finished batch below the
// minimum quality is sent to Scrap instead of FinishedGoods.
const batch = input.WorkInProcess[0];
return batch.processing_left <= 0 && batch.quality < parameters.min_quality;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 1800,
        y: 285,
      },
      {
        id: "MachineBreakdown",
        description:
          "The running machine breaks down, losing health in the process; the hazard rises with wear and poor health.",
        inputArcs: [
          {
            placeId: "MachineUp",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "MachineDown",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Breakdown hazard rises with wear and with poor health: a worn or unhealthy
// machine fails far more often than the base rate. This is what makes
// preventive maintenance worthwhile.
const machine = input.MachineUp[0];
return parameters.machine_breakdown_rate * (1 + machine.wear * 3 + Math.max(0, 0.5 - machine.health));`,
        transitionKernelCode: `// Move the machine to the Down place, knocking off a chunk of health.
const machine = input.MachineUp[0];
return { MachineDown: [{ health: Math.max(0, machine.health - 0.15), wear: machine.wear }] };`,
        x: 120,
        y: 720,
      },
      {
        id: "RepairMachine",
        description:
          "A broken machine is repaired, restoring most of its health and removing most of its wear.",
        inputArcs: [
          {
            placeId: "MachineDown",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "MachineUp",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// A broken machine is repaired at a constant rate (mean time-to-repair).
return parameters.machine_repair_rate;`,
        transitionKernelCode: `// Repair restores most health and removes most wear, returning the machine
// to the Up place — a large but incomplete reset compared with maintenance.
const machine = input.MachineDown[0];
return { MachineUp: [{ health: Math.min(1, machine.health + 0.55), wear: Math.max(0, machine.wear * 0.45) }] };`,
        x: 675,
        y: 705,
      },
      {
        id: "PreventiveMaintenance",
        description:
          "Maintenance on the running machine boosts health and shaves off wear without taking it offline, and is more likely once wear builds up.",
        inputArcs: [
          {
            placeId: "MachineUp",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "MachineUp",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Preventive maintenance happens on the running machine (Up -> Up). It is
// performed much more eagerly once wear passes 25%, and only occasionally
// otherwise, so the strategy is "service it before it breaks".
const machine = input.MachineUp[0];
return machine.wear > 0.25 ? parameters.maintenance_rate * (1 + machine.wear) : parameters.maintenance_rate * 0.2;`,
        transitionKernelCode: `// Maintenance boosts health and shaves off some wear without taking the
// machine offline — cheaper and less disruptive than a full repair.
const machine = input.MachineUp[0];
return { MachineUp: [{ health: Math.min(1, machine.health + parameters.maintenance_health_boost), wear: Math.max(0, machine.wear * 0.65) }] };`,
        x: 1245,
        y: 765,
      },
      {
        id: "CustomerDemandArrives",
        description:
          "External demand source: new customer orders arrive at a constant rate, classified as VIP or standard priority.",
        inputArcs: [],
        outputArcs: [
          {
            placeId: "OpenOrders",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Customers arrive at a constant rate. This transition has no input arcs,
// so it acts as an external (Poisson) arrival source for new orders.
return parameters.demand_rate;`,
        transitionKernelCode: `// Create one new open order, classified as VIP or standard.
// Draw ONE uniform sample and reuse it via .map() so that priority and the
// promised lead time stay consistent (a VIP both has priority 1 AND the
// shorter promise). Sampling twice could give contradictory results.
const priorityDraw = Distribution.Uniform(0, 1);
return {
  OpenOrders: [{
    age: 0,
    priority: priorityDraw.map(v => v < parameters.vip_fraction ? 1 : 0),
    promised_lead_time: priorityDraw.map(v => v < parameters.vip_fraction ? 1.5 : 3.5),
  }],
};`,
        x: 1800,
        y: 585,
      },
      {
        id: "FulfillOpenOrderFromStock",
        description:
          "Pairs an open order with finished-goods stock and dispatches it as an outbound shipment, favouring VIP orders.",
        inputArcs: [
          {
            placeId: "OpenOrders",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "FinishedGoods",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "OutboundShipments",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Fulfil an order directly from stock. This transition needs both an open
// order AND a finished good (two standard input arcs), so it only fires when
// inventory is available. VIP orders are served faster via a rate boost.
const order = input.OpenOrders[0];
const priorityBoost = order.priority > 0.5 ? 1.6 : 1;
return parameters.fulfillment_rate * priorityBoost;`,
        transitionKernelCode: `// Turn the fulfilled order into an outbound shipment.
const order = input.OpenOrders[0];
const eta = Distribution.Gaussian(parameters.outbound_lead_time, parameters.outbound_lead_time * 0.25).map(v => Math.max(0.05, v));
return {
  OutboundShipments: [{
    eta,
    risk_score: Distribution.Uniform(0, 1),
    source: order.priority > 0.5 ? 9 : 8, // 8/9 mark standard/VIP from-stock shipments.
    cost: parameters.outbound_cost + (order.priority > 0.5 ? 3 : 0),
  }],
};`,
        x: 2355,
        y: 450,
      },
      {
        id: "ConvertAgingOrderToBackorder",
        description:
          "An open order that has outlived its promised lead time while stock is empty becomes a backorder.",
        inputArcs: [
          {
            placeId: "OpenOrders",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "FinishedGoods",
            weight: 1,
            type: "inhibitor",
          },
        ],
        outputArcs: [
          {
            placeId: "Backorders",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// An aging order with no stock to fill it becomes a backorder. The inhibitor
// arc from FinishedGoods means this can ONLY fire when stock is empty, and we
// also wait until the order has exceeded its promised lead time (rate 0 until
// then). VIP orders are escalated to backorder sooner.
const order = input.OpenOrders[0];
if (order.age < order.promised_lead_time) return 0;
return parameters.backorder_conversion_rate * (order.priority > 0.5 ? 1.8 : 1);`,
        transitionKernelCode: `// Carry the order's age, priority, and promise across to the Backorders place.
const order = input.OpenOrders[0];
return { Backorders: [{ age: order.age, priority: order.priority, promised_lead_time: order.promised_lead_time }] };`,
        x: 2355,
        y: 585,
      },
      {
        id: "FulfillBackorder",
        description:
          "Once stock is replenished, ships a waiting backorder (VIPs first), with an age surcharge on its cost.",
        inputArcs: [
          {
            placeId: "Backorders",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "FinishedGoods",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "OutboundShipments",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Once stock is replenished, backorders are cleared (again favouring VIPs).
// Requires both a backorder and a finished good, so it competes with new
// open-order fulfilment for the same inventory.
const order = input.Backorders[0];
return parameters.backorder_fulfillment_rate * (order.priority > 0.5 ? 1.7 : 1);`,
        transitionKernelCode: `// Ship the backordered item. Late backorders cost more (the age surcharge),
// reflecting expediting and goodwill costs.
const order = input.Backorders[0];
return {
  OutboundShipments: [{
    eta: Distribution.Gaussian(parameters.outbound_lead_time, parameters.outbound_lead_time * 0.35).map(v => Math.max(0.05, v)),
    risk_score: Distribution.Uniform(0, 1),
    source: order.priority > 0.5 ? 7 : 6, // 6/7 mark standard/VIP backorder shipments.
    cost: parameters.outbound_cost + 2 + order.age * 0.1,
  }],
};`,
        x: 2925,
        y: 390,
      },
      {
        id: "CustomerCancelsBackorder",
        description:
          "A waiting customer gives up: the cancellation hazard grows with the backorder's age, and VIP customers are more patient.",
        inputArcs: [
          {
            placeId: "Backorders",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Cancelled",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Waiting customers may give up. The cancellation hazard grows with the
// order's age, so long-unfilled backorders are increasingly likely to be
// lost. VIPs are modelled as slightly more patient (lower multiplier).
const order = input.Backorders[0];
const vipPatience = order.priority > 0.5 ? 0.6 : 1;
return vipPatience * (parameters.cancel_base_rate + order.age * parameters.cancel_age_factor);`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 2925,
        y: 615,
      },
      {
        id: "OutboundDelivered",
        description:
          "An arrived outbound shipment below the loss threshold reaches the customer.",
        inputArcs: [
          {
            placeId: "OutboundShipments",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Delivered",
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `// Last-mile delivery succeeds when the outbound shipment has arrived and its
// risk score is below the loss threshold — the demand-side mirror of the
// inbound received/damaged split.
const shipment = input.OutboundShipments[0];
return shipment.eta <= 0 && shipment.risk_score < parameters.outbound_loss_threshold;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 3480,
        y: 540,
      },
      {
        id: "OutboundLostOrDamaged",
        description:
          "The competing last-mile outcome: an arrived shipment at or above the loss threshold never reaches the customer.",
        inputArcs: [
          {
            placeId: "OutboundShipments",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Lost",
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `// The competing outcome to delivery: an arrived shipment at or above the
// loss threshold is lost in transit and never reaches the customer.
const shipment = input.OutboundShipments[0];
return shipment.eta <= 0 && shipment.risk_score >= parameters.outbound_loss_threshold;`,
        transitionKernelCode: `// This transition only routes/marks tokens — the destination place needs
// no computed attributes — so the kernel returns no token data.
return {};`,
        x: 3480,
        y: 390,
      },
    ],
    types: [
      {
        id: "Shipment",
        description:
          "Goods in transit, inbound or outbound: time to arrival (eta), damage/loss risk score, originating supplier, and accumulated cost.",
        iconSlug: "truck",
        displayColor: "#2563eb",
        elements: [
          {
            id: "eta",
            type: "real",
          },
          {
            id: "risk_score",
            type: "real",
          },
          {
            id: "source",
            type: "integer",
          },
          {
            id: "cost",
            type: "real",
          },
        ],
      },
      {
        id: "CustomerOrder",
        description:
          "A customer order: its age since arrival, VIP-or-standard priority, and the lead time promised to the customer.",
        iconSlug: "clipboard",
        displayColor: "#f97316",
        elements: [
          {
            id: "age",
            type: "real",
          },
          {
            id: "priority",
            type: "real",
          },
          {
            id: "promised_lead_time",
            type: "real",
          },
        ],
      },
      {
        id: "ProductionBatch",
        description:
          "A batch on the factory floor: remaining processing time, decaying quality, the supplier mix of its material, and accumulated cost.",
        iconSlug: "box",
        displayColor: "#16a34a",
        elements: [
          {
            id: "processing_left",
            type: "real",
          },
          {
            id: "quality",
            type: "real",
          },
          {
            id: "source_mix",
            type: "real",
          },
          {
            id: "cost",
            type: "real",
          },
        ],
      },
      {
        id: "FactoryMachine",
        description:
          "The production machine, tracked by health (gates production and drops on breakdown) and wear (raises the breakdown hazard).",
        iconSlug: "cog",
        displayColor: "#64748b",
        elements: [
          {
            id: "health",
            type: "real",
          },
          {
            id: "wear",
            type: "real",
          },
        ],
      },
    ],
    differentialEquations: [
      {
        id: "ShipmentETACountdown",
        colorId: "Shipment",
        arity: 1,
        code: `// Counts the shipment's ETA down by 1 per simulated unit of time. Dynamics
// return DERIVATIVES, so eta: -1 means "decrease eta at rate 1"; once it
// reaches 0 the derivative becomes 0 (it holds, ready for arrival predicates).
// All other attributes are constant during transit (derivative 0).
return {
  eta: token.eta > 0 ? -1 : 0,
  risk_score: 0,
  cost: 0,
};`,
      },
      {
        id: "OrderAging",
        colorId: "CustomerOrder",
        arity: 1,
        code: `// Every waiting order ages at a constant rate (age derivative = 1), driving
// the backorder-conversion and cancellation hazards that depend on age.
return {
  age: 1,
  priority: 0,
  promised_lead_time: 0,
};`,
      },
      {
        id: "BatchProcessingCountdown",
        colorId: "ProductionBatch",
        arity: 1,
        code: `// While a batch is in process, processing_left counts down toward 0 and its
// quality slowly decays. So a batch that sits in WIP too long can drift below
// the minimum quality and end up scrapped rather than finished.
const { processing_left, quality } = token;
return {
  processing_left: processing_left > 0 ? -parameters.production_progress_rate : 0,
  // Decay stops at 0 so quality stays within its implied [0, 1] range
  // (a batch is scrapped once it falls below the minimum quality anyway).
  quality: quality > 0 ? -parameters.quality_decay_rate : 0,
  source_mix: 0,
  cost: 0,
};`,
      },
      {
        id: "MachineHealthDrift",
        colorId: "FactoryMachine",
        arity: 1,
        code: `// The running machine continuously loses a little health and gains a little
// wear even between batches. Combined with the per-batch wear in production,
// this is the slow degradation that maintenance and repair counteract.
const { health, wear } = token;
return {
  health: health > 0 ? -parameters.machine_health_decay : 0,
  // Wear accrues only up to 1 so it stays within its implied [0, 1] range.
  wear: wear < 1 ? parameters.machine_wear_rate : 0,
};`,
      },
    ],
    parameters: [
      {
        id: "demand_rate",
        name: "Customer Demand Rate",
        type: "real",
        defaultValue: "0.55",
      },
      {
        id: "vip_fraction",
        name: "VIP Order Fraction",
        type: "real",
        defaultValue: "0.12",
      },
      {
        id: "supplier_a_order_rate",
        name: "Supplier A Order Rate",
        type: "real",
        defaultValue: "0.42",
      },
      {
        id: "supplier_b_order_rate",
        name: "Supplier B Order Rate",
        type: "real",
        defaultValue: "0.28",
      },
      {
        id: "supplier_a_lead_time",
        name: "Supplier A Mean Lead Time",
        type: "real",
        defaultValue: "4",
      },
      {
        id: "supplier_b_lead_time",
        name: "Supplier B Mean Lead Time",
        type: "real",
        defaultValue: "7",
      },
      {
        id: "lead_time_cv",
        name: "Inbound Lead Time CV",
        type: "real",
        defaultValue: "0.35",
      },
      {
        id: "supplier_a_disruption_rate",
        name: "Supplier A Disruption Rate",
        type: "real",
        defaultValue: "0.025",
      },
      {
        id: "supplier_a_repair_rate",
        name: "Supplier A Recovery Rate",
        type: "real",
        defaultValue: "0.18",
      },
      {
        id: "supplier_b_disruption_rate",
        name: "Supplier B Disruption Rate",
        type: "real",
        defaultValue: "0.015",
      },
      {
        id: "supplier_b_repair_rate",
        name: "Supplier B Recovery Rate",
        type: "real",
        defaultValue: "0.14",
      },
      {
        id: "supplier_a_cost",
        name: "Supplier A Unit Cost",
        type: "real",
        defaultValue: "16",
      },
      {
        id: "supplier_b_cost",
        name: "Supplier B Unit Cost",
        type: "real",
        defaultValue: "12",
      },
      {
        id: "supplier_a_risk_multiplier",
        name: "Supplier A Risk Multiplier",
        type: "real",
        defaultValue: "0.75",
      },
      {
        id: "supplier_b_risk_multiplier",
        name: "Supplier B Risk Multiplier",
        type: "real",
        defaultValue: "1.15",
      },
      {
        id: "inbound_damage_threshold",
        name: "Inbound Damage Threshold",
        type: "real",
        defaultValue: "0.88",
      },
      {
        id: "production_rate",
        name: "Production Start Rate",
        type: "real",
        defaultValue: "0.9",
      },
      {
        id: "production_time_mean",
        name: "Mean Production Time",
        type: "real",
        defaultValue: "2.5",
      },
      {
        id: "production_time_sd",
        name: "Production Time Std Dev",
        type: "real",
        defaultValue: "0.65",
      },
      {
        id: "production_progress_rate",
        name: "Production Progress Rate",
        type: "real",
        defaultValue: "1",
      },
      {
        id: "quality_decay_rate",
        name: "WIP Quality Decay Rate",
        type: "real",
        defaultValue: "0.01",
      },
      {
        id: "min_quality",
        name: "Minimum Acceptable Quality",
        type: "real",
        defaultValue: "0.72",
      },
      {
        id: "production_unit_cost",
        name: "Production Unit Cost",
        type: "real",
        defaultValue: "8",
      },
      {
        id: "wear_quality_penalty",
        name: "Wear Quality Penalty",
        type: "real",
        defaultValue: "0.18",
      },
      {
        id: "wear_per_pallet",
        name: "Wear Per Pallet",
        type: "real",
        defaultValue: "0.012",
      },
      {
        id: "wear_cost_penalty",
        name: "Wear Cost Penalty",
        type: "real",
        defaultValue: "4",
      },
      {
        id: "min_machine_health",
        name: "Minimum Machine Health",
        type: "real",
        defaultValue: "0.18",
      },
      {
        id: "machine_breakdown_rate",
        name: "Machine Breakdown Rate",
        type: "real",
        defaultValue: "0.012",
      },
      {
        id: "machine_repair_rate",
        name: "Machine Repair Rate",
        type: "real",
        defaultValue: "0.22",
      },
      {
        id: "machine_health_decay",
        name: "Machine Health Decay",
        type: "real",
        defaultValue: "0.006",
      },
      {
        id: "machine_wear_rate",
        name: "Machine Wear Drift",
        type: "real",
        defaultValue: "0.002",
      },
      {
        id: "fulfillment_rate",
        name: "Same-Day Fulfillment Rate",
        type: "real",
        defaultValue: "1.4",
      },
      {
        id: "backorder_conversion_rate",
        name: "Backorder Conversion Rate",
        type: "real",
        defaultValue: "1.0",
      },
      {
        id: "backorder_fulfillment_rate",
        name: "Backorder Fulfillment Rate",
        type: "real",
        defaultValue: "0.75",
      },
      {
        id: "cancel_base_rate",
        name: "Base Cancellation Rate",
        type: "real",
        defaultValue: "0.015",
      },
      {
        id: "cancel_age_factor",
        name: "Cancellation Age Factor",
        type: "real",
        defaultValue: "0.006",
      },
      {
        id: "outbound_lead_time",
        name: "Outbound Mean Lead Time",
        type: "real",
        defaultValue: "1.2",
      },
      {
        id: "outbound_loss_threshold",
        name: "Outbound Loss Threshold",
        type: "real",
        defaultValue: "0.96",
      },
      {
        id: "outbound_cost",
        name: "Outbound Shipment Cost",
        type: "real",
        defaultValue: "5",
      },
      {
        id: "max_eta_visual",
        name: "Visualizer Max ETA",
        type: "real",
        defaultValue: "10",
      },
      {
        id: "maintenance_rate",
        name: "Preventive Maintenance Rate",
        type: "real",
        defaultValue: "0.05",
      },
      {
        id: "maintenance_health_boost",
        name: "Maintenance Health Boost",
        type: "real",
        defaultValue: "0.28",
      },
      {
        id: "initial_raw_materials",
        name: "Initial Raw Materials",
        type: "integer",
        defaultValue: "8",
      },
      {
        id: "initial_finished_goods",
        name: "Initial Finished Goods",
        type: "integer",
        defaultValue: "12",
      },
    ],
    metrics: [
      {
        id: "service_level",
        description:
          "Fraction of completed demand outcomes that reached the customer instead of being lost or cancelled.",
        code: `// Of all orders that reached a terminal outcome, the share that were
// delivered (vs. lost in transit or cancelled while waiting). Returns 1
// before any outcome exists to avoid dividing by zero.
const delivered = state.places.Delivered.count;
const failed = state.places.Lost.count + state.places.Cancelled.count;
const total = delivered + failed;
return total === 0 ? 1 : delivered / total;`,
      },
      {
        id: "customer_pressure",
        description:
          "Total orders currently waiting either as open orders or backorders.",
        code: `return state.places.OpenOrders.count + state.places.Backorders.count;`,
      },
      {
        id: "stock_position",
        description: "Finished goods inventory minus customer backorders.",
        code: `return state.places.FinishedGoods.count - state.places.Backorders.count;`,
      },
      {
        id: "inbound_pipeline",
        description:
          "Number of raw-material shipments currently in transit from both suppliers.",
        code: `return state.places.InboundShipments.count;`,
      },
      {
        id: "average_inbound_risk",
        description:
          "Mean risk score of shipments currently in the inbound pipeline.",
        code: `const shipments = state.places.InboundShipments.tokens;
if (shipments.length === 0) return 0;
return shipments.reduce((sum, s) => sum + s.risk_score, 0) / shipments.length;`,
      },
      {
        id: "factory_available",
        description: "1 when the production machine is up, 0 when it is down.",
        code: `return state.places.MachineUp.count > 0 ? 1 : 0;`,
      },
      {
        id: "scrap_fraction",
        description:
          "Share of completed production batches that failed quality inspection.",
        code: `// Scrapped batches as a share of all completed batches. "Good" counts every
// batch that passed quality, wherever it ended up downstream (in stock, in
// transit, delivered, or even lost) — so this measures production quality,
// not delivery success.
const scrap = state.places.Scrap.count;
const good = state.places.FinishedGoods.count + state.places.OutboundShipments.count + state.places.Delivered.count + state.places.Lost.count;
const total = scrap + good;
return total === 0 ? 0 : scrap / total;`,
      },
      {
        id: "suppliers_down",
        description: "How many of the two suppliers are currently disrupted.",
        code: `return state.places.SupplierADown.count + state.places.SupplierBDown.count;`,
      },
      {
        id: "average_waiting_order_age",
        description: "Average age in days of all unfulfilled customer orders.",
        code: `const orders = state.places.OpenOrders.tokens.concat(state.places.Backorders.tokens);
if (orders.length === 0) return 0;
return orders.reduce((sum, o) => sum + o.age, 0) / orders.length;`,
      },
    ],
    scenarios: [
      {
        id: "balanced_dual_source",
        description:
          "Baseline: moderate demand, split sourcing between reliable Supplier A and lower-cost Supplier B, normal factory reliability.",
        scenarioParameters: [
          {
            type: "real",
            id: "demand_multiplier",
            default: 1,
          },
          {
            type: "ratio",
            id: "a_share_bias",
            default: 1,
          },
          {
            type: "integer",
            id: "initial_raw_materials",
            default: 8,
          },
          {
            type: "integer",
            id: "initial_finished_goods",
            default: 12,
          },
        ],
        parameterOverrides: {
          demand_rate: "parameters.demand_rate * scenario.demand_multiplier",
          supplier_a_order_rate:
            "parameters.supplier_a_order_rate * scenario.a_share_bias",
          supplier_b_order_rate:
            "parameters.supplier_b_order_rate * (2 - scenario.a_share_bias)",
          initial_raw_materials: "scenario.initial_raw_materials",
          initial_finished_goods: "scenario.initial_finished_goods",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "demand_multiplier",
                type: "real",
                expression: "1",
                exposed: true,
                optimize: null,
              },
              {
                name: "a_share_bias",
                type: "ratio",
                expression: "1",
                exposed: true,
                optimize: null,
              },
              {
                name: "initial_raw_materials",
                type: "integer",
                expression: "8",
                exposed: true,
                optimize: null,
              },
              {
                name: "initial_finished_goods",
                type: "integer",
                expression: "12",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "demand_rate",
                expression:
                  "parameters.demand_rate * scenario.demand_multiplier",
                optimize: null,
              },
              {
                parameterId: "supplier_a_order_rate",
                expression:
                  "parameters.supplier_a_order_rate * scenario.a_share_bias",
                optimize: null,
              },
              {
                parameterId: "supplier_b_order_rate",
                expression:
                  "parameters.supplier_b_order_rate * (2 - scenario.a_share_bias)",
                optimize: null,
              },
              {
                parameterId: "initial_raw_materials",
                expression: "scenario.initial_raw_materials",
                optimize: null,
              },
              {
                parameterId: "initial_finished_goods",
                expression: "scenario.initial_finished_goods",
                optimize: null,
              },
            ],
            places: {
              SupplierAAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierADown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              SupplierBAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierBDown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              RawMaterials: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.initial_raw_materials",
                  optimize: null,
                },
              },
              DamagedInbound: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              FinishedGoods: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.initial_finished_goods",
                  optimize: null,
                },
              },
              Scrap: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Delivered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Lost: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Cancelled: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              InboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              WorkInProcess: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OpenOrders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              Backorders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OutboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              MachineUp: {
                kind: "coloured",
                variables: [],
                rows: [
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "0.95",
                        optimize: null,
                      },
                      {
                        expression: "0.08",
                        optimize: null,
                      },
                    ],
                  },
                ],
                sharedColumns: {},
              },
              MachineDown: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
            },
          },
        },
      },
      {
        id: "demand_surge_and_port_congestion",
        description:
          "High demand coincides with slower, riskier inbound logistics. Useful for exploring backlog and service-level collapse.",
        scenarioParameters: [
          {
            type: "real",
            id: "demand_multiplier",
            default: 1.8,
          },
          {
            type: "real",
            id: "lead_time_multiplier",
            default: 1.7,
          },
          {
            type: "real",
            id: "damage_threshold",
            default: 0.78,
          },
          {
            type: "integer",
            id: "initial_finished_goods",
            default: 18,
          },
        ],
        parameterOverrides: {
          demand_rate: "parameters.demand_rate * scenario.demand_multiplier",
          supplier_a_lead_time:
            "parameters.supplier_a_lead_time * scenario.lead_time_multiplier",
          supplier_b_lead_time:
            "parameters.supplier_b_lead_time * scenario.lead_time_multiplier",
          inbound_damage_threshold: "scenario.damage_threshold",
          initial_finished_goods: "scenario.initial_finished_goods",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "demand_multiplier",
                type: "real",
                expression: "1.8",
                exposed: true,
                optimize: null,
              },
              {
                name: "lead_time_multiplier",
                type: "real",
                expression: "1.7",
                exposed: true,
                optimize: null,
              },
              {
                name: "damage_threshold",
                type: "real",
                expression: "0.78",
                exposed: true,
                optimize: null,
              },
              {
                name: "initial_finished_goods",
                type: "integer",
                expression: "18",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "demand_rate",
                expression:
                  "parameters.demand_rate * scenario.demand_multiplier",
                optimize: null,
              },
              {
                parameterId: "supplier_a_lead_time",
                expression:
                  "parameters.supplier_a_lead_time * scenario.lead_time_multiplier",
                optimize: null,
              },
              {
                parameterId: "supplier_b_lead_time",
                expression:
                  "parameters.supplier_b_lead_time * scenario.lead_time_multiplier",
                optimize: null,
              },
              {
                parameterId: "inbound_damage_threshold",
                expression: "scenario.damage_threshold",
                optimize: null,
              },
              {
                parameterId: "initial_finished_goods",
                expression: "scenario.initial_finished_goods",
                optimize: null,
              },
            ],
            places: {
              SupplierAAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierADown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              SupplierBAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierBDown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              RawMaterials: {
                kind: "uncoloured",
                count: {
                  expression: "6",
                  optimize: null,
                },
              },
              DamagedInbound: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              FinishedGoods: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.initial_finished_goods",
                  optimize: null,
                },
              },
              Scrap: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Delivered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Lost: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Cancelled: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              InboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              WorkInProcess: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OpenOrders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              Backorders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OutboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              MachineUp: {
                kind: "coloured",
                variables: [],
                rows: [
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "0.9",
                        optimize: null,
                      },
                      {
                        expression: "0.12",
                        optimize: null,
                      },
                    ],
                  },
                ],
                sharedColumns: {},
              },
              MachineDown: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
            },
          },
        },
      },
      {
        id: "reliable_supplier_outage",
        description:
          "Supplier A starts disrupted, forcing the network toward cheaper but slower Supplier B until A recovers.",
        scenarioParameters: [
          {
            type: "real",
            id: "a_recovery_rate",
            default: 0.08,
          },
          {
            type: "real",
            id: "b_expedite_multiplier",
            default: 1.6,
          },
          {
            type: "integer",
            id: "initial_finished_goods",
            default: 10,
          },
        ],
        parameterOverrides: {
          supplier_a_repair_rate: "scenario.a_recovery_rate",
          supplier_b_order_rate:
            "parameters.supplier_b_order_rate * scenario.b_expedite_multiplier",
          initial_finished_goods: "scenario.initial_finished_goods",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "a_recovery_rate",
                type: "real",
                expression: "0.08",
                exposed: true,
                optimize: null,
              },
              {
                name: "b_expedite_multiplier",
                type: "real",
                expression: "1.6",
                exposed: true,
                optimize: null,
              },
              {
                name: "initial_finished_goods",
                type: "integer",
                expression: "10",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "supplier_a_repair_rate",
                expression: "scenario.a_recovery_rate",
                optimize: null,
              },
              {
                parameterId: "supplier_b_order_rate",
                expression:
                  "parameters.supplier_b_order_rate * scenario.b_expedite_multiplier",
                optimize: null,
              },
              {
                parameterId: "initial_finished_goods",
                expression: "scenario.initial_finished_goods",
                optimize: null,
              },
            ],
            places: {
              SupplierAAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              SupplierADown: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierBAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierBDown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              RawMaterials: {
                kind: "uncoloured",
                count: {
                  expression: "8",
                  optimize: null,
                },
              },
              DamagedInbound: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              FinishedGoods: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.initial_finished_goods",
                  optimize: null,
                },
              },
              Scrap: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Delivered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Lost: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Cancelled: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              InboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              WorkInProcess: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OpenOrders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              Backorders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OutboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              MachineUp: {
                kind: "coloured",
                variables: [],
                rows: [
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "0.94",
                        optimize: null,
                      },
                      {
                        expression: "0.1",
                        optimize: null,
                      },
                    ],
                  },
                ],
                sharedColumns: {},
              },
              MachineDown: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
            },
          },
        },
      },
      {
        id: "low_cost_sourcing_strategy",
        description:
          "Procurement leans into Supplier B. Costs fall conceptually, but longer lead times and higher risk stress service performance.",
        scenarioParameters: [
          {
            type: "real",
            id: "a_order_multiplier",
            default: 0.35,
          },
          {
            type: "real",
            id: "b_order_multiplier",
            default: 1.9,
          },
          {
            type: "real",
            id: "b_risk_multiplier",
            default: 1.45,
          },
          {
            type: "integer",
            id: "initial_raw_materials",
            default: 12,
          },
        ],
        parameterOverrides: {
          supplier_a_order_rate:
            "parameters.supplier_a_order_rate * scenario.a_order_multiplier",
          supplier_b_order_rate:
            "parameters.supplier_b_order_rate * scenario.b_order_multiplier",
          supplier_b_risk_multiplier: "scenario.b_risk_multiplier",
          initial_raw_materials: "scenario.initial_raw_materials",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "a_order_multiplier",
                type: "real",
                expression: "0.35",
                exposed: true,
                optimize: null,
              },
              {
                name: "b_order_multiplier",
                type: "real",
                expression: "1.9",
                exposed: true,
                optimize: null,
              },
              {
                name: "b_risk_multiplier",
                type: "real",
                expression: "1.45",
                exposed: true,
                optimize: null,
              },
              {
                name: "initial_raw_materials",
                type: "integer",
                expression: "12",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "supplier_a_order_rate",
                expression:
                  "parameters.supplier_a_order_rate * scenario.a_order_multiplier",
                optimize: null,
              },
              {
                parameterId: "supplier_b_order_rate",
                expression:
                  "parameters.supplier_b_order_rate * scenario.b_order_multiplier",
                optimize: null,
              },
              {
                parameterId: "supplier_b_risk_multiplier",
                expression: "scenario.b_risk_multiplier",
                optimize: null,
              },
              {
                parameterId: "initial_raw_materials",
                expression: "scenario.initial_raw_materials",
                optimize: null,
              },
            ],
            places: {
              SupplierAAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierADown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              SupplierBAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierBDown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              RawMaterials: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.initial_raw_materials",
                  optimize: null,
                },
              },
              DamagedInbound: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              FinishedGoods: {
                kind: "uncoloured",
                count: {
                  expression: "8",
                  optimize: null,
                },
              },
              Scrap: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Delivered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Lost: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Cancelled: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              InboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              WorkInProcess: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OpenOrders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              Backorders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OutboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              MachineUp: {
                kind: "coloured",
                variables: [],
                rows: [
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "0.96",
                        optimize: null,
                      },
                      {
                        expression: "0.06",
                        optimize: null,
                      },
                    ],
                  },
                ],
                sharedColumns: {},
              },
              MachineDown: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
            },
          },
        },
      },
      {
        id: "resilience_investment",
        description:
          "Higher safety stock, more preventive maintenance, and faster repair/recovery rates reduce tail-risk events at the cost of extra buffer.",
        scenarioParameters: [
          {
            type: "integer",
            id: "initial_raw_materials",
            default: 18,
          },
          {
            type: "integer",
            id: "initial_finished_goods",
            default: 24,
          },
          {
            type: "real",
            id: "maintenance_multiplier",
            default: 2.2,
          },
          {
            type: "real",
            id: "supplier_recovery_multiplier",
            default: 1.8,
          },
        ],
        parameterOverrides: {
          maintenance_rate:
            "parameters.maintenance_rate * scenario.maintenance_multiplier",
          supplier_a_repair_rate:
            "parameters.supplier_a_repair_rate * scenario.supplier_recovery_multiplier",
          supplier_b_repair_rate:
            "parameters.supplier_b_repair_rate * scenario.supplier_recovery_multiplier",
          initial_raw_materials: "scenario.initial_raw_materials",
          initial_finished_goods: "scenario.initial_finished_goods",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "initial_raw_materials",
                type: "integer",
                expression: "18",
                exposed: true,
                optimize: null,
              },
              {
                name: "initial_finished_goods",
                type: "integer",
                expression: "24",
                exposed: true,
                optimize: null,
              },
              {
                name: "maintenance_multiplier",
                type: "real",
                expression: "2.2",
                exposed: true,
                optimize: null,
              },
              {
                name: "supplier_recovery_multiplier",
                type: "real",
                expression: "1.8",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "maintenance_rate",
                expression:
                  "parameters.maintenance_rate * scenario.maintenance_multiplier",
                optimize: null,
              },
              {
                parameterId: "supplier_a_repair_rate",
                expression:
                  "parameters.supplier_a_repair_rate * scenario.supplier_recovery_multiplier",
                optimize: null,
              },
              {
                parameterId: "supplier_b_repair_rate",
                expression:
                  "parameters.supplier_b_repair_rate * scenario.supplier_recovery_multiplier",
                optimize: null,
              },
              {
                parameterId: "initial_raw_materials",
                expression: "scenario.initial_raw_materials",
                optimize: null,
              },
              {
                parameterId: "initial_finished_goods",
                expression: "scenario.initial_finished_goods",
                optimize: null,
              },
            ],
            places: {
              SupplierAAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierADown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              SupplierBAvailable: {
                kind: "uncoloured",
                count: {
                  expression: "1",
                  optimize: null,
                },
              },
              SupplierBDown: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              RawMaterials: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.initial_raw_materials",
                  optimize: null,
                },
              },
              DamagedInbound: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              FinishedGoods: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.initial_finished_goods",
                  optimize: null,
                },
              },
              Scrap: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Delivered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Lost: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Cancelled: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              InboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              WorkInProcess: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OpenOrders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              Backorders: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              OutboundShipments: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
              MachineUp: {
                kind: "coloured",
                variables: [],
                rows: [
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "1",
                        optimize: null,
                      },
                      {
                        expression: "0.03",
                        optimize: null,
                      },
                    ],
                  },
                ],
                sharedColumns: {},
              },
              MachineDown: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
            },
          },
        },
      },
    ],
  },
};
