import type { SDCPN } from "../types/sdcpn";

/**
 * Software release pipeline with a single-deployment safety gate and an
 * incident feedback loop.
 *
 * Deployments and incidents arrive from source transitions at stochastic rates.
 * "Start Deployment" uses inhibitor arcs from IncidentBeingInvestigated and
 * DeploymentInProgress so a release can only begin when no incident is open and
 * no other deployment is running. In-progress deployments either finish
 * successfully or trigger "Deployment Causes Incident", which records a failure
 * and opens a new incident that re-closes the gate. Deployment `size` is sampled
 * lognormally and `risk`/`severity` are sampled with Gaussian noise (clamped via
 * `.map()`); larger/riskier releases finish more slowly and fail more often.
 *
 * Ships with per-place SVG visualizers, metrics (success/failure counts, queue
 * length, gate-blocked flag, failure share), and four scenarios. See
 * `docs/examples.md` (Deployment Pipeline).
 */
export const deploymentPipelineSDCPN: {
  title: string;
  petriNetDefinition: SDCPN;
} = {
  title: "Deployment Pipeline",
  petriNetDefinition: {
    description:
      "Software release pipeline with a single-deployment safety gate and an incident feedback loop: releases queue up, deploy one at a time while no incident is open, and either complete or fail and open a new incident that closes the gate.",
    places: [
      {
        id: "place__deployment-ready",
        name: "DeploymentReady",
        description:
          "Release queue: deployments waiting for the safety gate to open, each with a sampled size and risk.",
        colorId: "type__deployment",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "dynamics__deployment_age" }],
        x: 180,
        y: 0,
        visualizerCode: `// Release queue: one card per deployment waiting to start. Card colour goes
// green -> amber -> red with the deployment's risk, and width scales with its
// size, so a glance shows how risky/large the backlog is.

const width = 380;
const height = 170;

const visible = tokens.slice(0, 20);

return (
  <Visualizer.Svg viewBox={\`0 0 \${width} \${height}\`} backgroundColor="#eff6ff">
    <text x="18" y="28" fill="#1e3a8a" fontSize="18" fontWeight="700">
      Release queue
    </text>
    <text x="18" y="50" fill="#2563eb" fontSize="13">
      {tokens.length} waiting; hotter cards are riskier
    </text>

    {visible.map((deployment, index) => {
      const risk = Math.max(0, Math.min(1, deployment.risk));
      const size = Math.max(0.4, Math.min(2.2, deployment.size));
      const x = 18 + (index % 10) * 34;
      const y = 68 + Math.floor(index / 10) * 42;
      const fill =
        risk < 0.25 ? "#22c55e" : risk < 0.55 ? "#f59e0b" : "#ef4444";

      return (
        <g key={index}>
          <rect
            x={x}
            y={y}
            width={22 * size}
            height="28"
            rx="4"
            fill={fill}
            stroke="#1e3a8a"
            strokeWidth="1"
            opacity="0.9"
          />
          <text
            x={x + 5}
            y={y + 19}
            fill="white"
            fontSize="12"
            fontWeight="700"
          >
            {Math.round(risk * 100)}
          </text>
        </g>
      );
    })}
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
      },
      {
        id: "place__incident-being-investigated",
        name: "IncidentBeingInvestigated",
        description:
          "Open incidents under investigation. Any token here closes the deployment gate through the inhibitor arc into Start Deployment.",
        colorId: "type__incident",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "dynamics__incident_age" }],
        x: 675,
        y: 510,
        visualizerCode: `// Incident bridge: one bar per open incident, taller and darker with severity.
// Because this place feeds an inhibitor arc into Start Deployment, any bar
// shown here means the deployment gate is currently closed.

const width = 380;
const height = 170;

const visible = tokens.slice(0, 10);

return (
  <Visualizer.Svg viewBox={\`0 0 \${width} \${height}\`} backgroundColor="#fff1f2">
    <text x="18" y="30" fill="#991b1b" fontSize="18" fontWeight="700">
      Incident bridge
    </text>
    <text x="18" y="52" fill="#dc2626" fontSize="13">
      Inhibits new deployments while any card is present
    </text>

    {visible.length === 0 && (
      <text x="18" y="98" fill="#16a34a" fontSize="18">
        No active incident — deploy gate open
      </text>
    )}

    {visible.map((incident, index) => {
      const sev = Math.max(0, Math.min(1, incident.severity));
      const x = 20 + index * 34;
      const h = 24 + sev * 52;
      const y = 142 - h;

      return (
        <g key={index}>
          <rect
            x={x}
            y={y}
            width="24"
            height={h}
            rx="5"
            fill={sev < 0.35 ? "#fb923c" : sev < 0.7 ? "#ef4444" : "#7f1d1d"}
          />
          <text
            x={x + 6}
            y={y - 5}
            fill="#991b1b"
            fontSize="11"
            fontWeight="700"
          >
            S{Math.ceil(sev * 5)}
          </text>
        </g>
      );
    })}
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
      },
      {
        id: "place__deployment-in-progress",
        name: "DeploymentInProgress",
        description:
          "The deployment currently rolling out — at most one, enforced by this place's inhibitor arc into Start Deployment. It either finishes successfully or fails and opens an incident.",
        colorId: "type__deployment",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "dynamics__deployment_age" }],
        x: 150,
        y: 315,
        visualizerCode: `// Deployment lane: shows the single in-progress deployment as a progress bar
// (estimated from its age relative to size), coloured by risk. Empty when the
// lane is idle — the inhibitor arc allows only one deployment at a time.

const width = 380;
const height = 170;

const deployment = tokens[0];
const risk = deployment ? Math.max(0, Math.min(1, deployment.risk)) : 0;
const age = deployment ? deployment.age : 0;
const size = deployment ? deployment.size : 0;
const progress = deployment
  ? Math.max(0.08, Math.min(1, age / Math.max(1, size * 6)))
  : 0;

return (
  <Visualizer.Svg viewBox={\`0 0 \${width} \${height}\`} backgroundColor="#ecfeff">
    <text x="18" y="30" fill="#155e75" fontSize="18" fontWeight="700">
      Deployment lane
    </text>

    {!deployment && (
      <text x="18" y="88" fill="#0891b2" fontSize="18">
        Idle — ready for next safe release
      </text>
    )}

    {deployment && (
      <g>
        <rect
          x="24"
          y="70"
          width="318"
          height="30"
          rx="15"
          fill="#cffafe"
          stroke="#0891b2"
        />
        <rect
          x="24"
          y="70"
          width={318 * progress}
          height="30"
          rx="15"
          fill={risk < 0.35 ? "#06b6d4" : risk < 0.65 ? "#f59e0b" : "#ef4444"}
        />
        <circle
          cx={24 + 318 * progress}
          cy="85"
          r="19"
          fill="#ffffff"
          stroke="#155e75"
          strokeWidth="3"
        />
        <text
          x={24 + 318 * progress - 8}
          y="91"
          fill="#155e75"
          fontSize="18"
          fontWeight="700"
        >
          ▶
        </text>
        <text x="24" y="130" fill="#155e75" fontSize="14">
          size {size.toFixed(2)} · risk {Math.round(risk * 100)}% · age{" "}
          {age.toFixed(1)}s
        </text>
      </g>
    )}
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
      },
      {
        id: "place__completed-deployments",
        name: "CompletedDeployments",
        description:
          "Archive of releases that finished without causing an incident, keeping their size, risk, and run time for metrics.",
        colorId: "type__deployment",
        dynamicsEnabled: false,
        x: 825,
        y: 210,
        visualizerCode: `// Successful releases: a tally of completed deployments (most recent last).
// Each green check is one deployment that finished without causing an incident.

const width = 360;
const height = 160;

const visible = tokens.slice(-24);

return (
  <Visualizer.Svg viewBox={\`0 0 \${width} \${height}\`} backgroundColor="#f0fdf4">
    <text x="18" y="30" fill="#166534" fontSize="18" fontWeight="700">
      Successful releases
    </text>
    <text x="18" y="54" fill="#16a34a" fontSize="13">
      {tokens.length} completed deployments
    </text>

    {visible.map((deployment, index) => {
      const x = 18 + (index % 12) * 27;
      const y = 74 + Math.floor(index / 12) * 31;

      return (
        <g key={index}>
          <rect
            x={x}
            y={y}
            width="21"
            height="23"
            rx="4"
            fill="#22c55e"
            stroke="#166534"
          />
          <path
            d={\`M \${x + 5} \${y + 12} L \${x + 9} \${y + 17} L \${x + 17} \${y + 7}\`}
            fill="none"
            stroke="white"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      );
    })}
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
      },
      {
        id: "place__resolved-incidents",
        name: "ResolvedIncidents",
        description:
          "Archive of closed incidents; they no longer block deployments but keep their severity and age as a record of operational load.",
        colorId: "type__incident",
        dynamicsEnabled: false,
        x: 1170,
        y: 510,
        visualizerCode: `// Closed incidents: a tally of resolved incident tickets (most recent last).

const width = 340;
const height = 150;

const visible = tokens.slice(-18);

return (
  <Visualizer.Svg viewBox={\`0 0 \${width} \${height}\`} backgroundColor="#f8fafc">
    <text x="18" y="30" fill="#334155" fontSize="18" fontWeight="700">
      Closed incidents
    </text>
    <text x="18" y="52" fill="#64748b" fontSize="13">
      {tokens.length} resolved tickets
    </text>

    {visible.map((incident, index) => {
      const x = 18 + (index % 9) * 34;
      const y = 72 + Math.floor(index / 9) * 30;

      return (
        <g key={index}>
          <rect
            x={x}
            y={y}
            width="25"
            height="20"
            rx="3"
            fill="#e2e8f0"
            stroke="#64748b"
          />
          <line
            x1={x + 5}
            y1={y + 10}
            x2={x + 20}
            y2={y + 10}
            stroke="#64748b"
            strokeWidth="2"
          />
        </g>
      );
    })}
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
      },
      {
        id: "place__failed-deployments",
        name: "FailedDeployments",
        description:
          "Archive of releases that failed mid-rollout and opened an incident, kept for failure-share metrics.",
        colorId: "type__deployment",
        dynamicsEnabled: false,
        visualizerCode: `// Failed releases: deployments that rolled back and opened an incident. The
// red cross marks each failure and its outline thickens with the deployment's
// risk, so the riskiest failures stand out.

const width = 360;
const height = 160;

const visible = tokens.slice(-18);

return (
  <Visualizer.Svg viewBox={\`0 0 \${width} \${height}\`} backgroundColor="#1f2937">
    <text x="18" y="30" fill="#fecaca" fontSize="18" fontWeight="700">
      Failed releases
    </text>
    <text x="18" y="54" fill="#fca5a5" fontSize="13">
      {tokens.length} rollback / incident-generating deploys
    </text>

    {visible.map((deployment, index) => {
      const x = 18 + (index % 9) * 36;
      const y = 76 + Math.floor(index / 9) * 34;
      const risk = Math.max(0, Math.min(1, deployment.risk));

      return (
        <g key={index}>
          <rect
            x={x}
            y={y}
            width="26"
            height="22"
            rx="4"
            fill="#991b1b"
            stroke="#fecaca"
            strokeWidth={1 + risk * 2}
          />
          <line
            x1={x + 7}
            y1={y + 6}
            x2={x + 19}
            y2={y + 16}
            stroke="#fee2e2"
            strokeWidth="2"
          />
          <line
            x1={x + 19}
            y1={y + 6}
            x2={x + 7}
            y2={y + 16}
            stroke="#fee2e2"
            strokeWidth="2"
          />
        </g>
      );
    })}
  </Visualizer.Svg>
);`,
        showAsInitialState: true,
        x: 870,
        y: 330,
      },
    ],
    transitions: [
      {
        id: "transition__create-deployment",
        name: "CreateDeployment",
        title: "Create Deployment",
        description:
          "External arrival of release candidates into the queue, with lognormal size and Gaussian risk sampled per deployment.",
        inputArcs: [],
        outputArcs: [
          {
            placeId: "place__deployment-ready",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `/**
 * Deployment arrivals.
 *
 * This stochastic lambda returns the expected number of new deployment
 * candidates created per simulation second. The transition has no input
 * places, so it behaves like an external arrival process feeding the
 * DeploymentReady queue.
 */
return parameters.deployment_creation_rate;`,
        transitionKernelCode: `/**
 * Create one coloured Deployment token.
 *
 * - size is sampled from a lognormal distribution so most releases are
 *   ordinary, with occasional large releases.
 * - risk is sampled from a Gaussian distribution and clamped to [0.02, 0.95]
 *   so every deployment has some risk but never exceeds a probability-like cap.
 * - age starts at zero and is advanced by the Deployment Age dynamics while the
 *   token waits or runs.
 */
const size = Distribution.Lognormal(Math.log(Math.max(0.1, parameters.mean_deployment_size)), 0.35);
const rawRisk = Distribution.Gaussian(0.28 * parameters.deployment_risk_multiplier, 0.16);
return {
  DeploymentReady: [
    {
      size,
      risk: rawRisk.map(r => Math.max(0.02, Math.min(0.95, r))),
      age: 0,
    },
  ],
};`,
        x: -90,
        y: 0,
      },
      {
        id: "transition__incident-raised",
        name: "IncidentRaised",
        title: "Incident Raised",
        description:
          "External incidents (infrastructure failures, customer-impacting issues) that open independently of deployments and close the release gate.",
        inputArcs: [],
        outputArcs: [
          {
            placeId: "place__incident-being-investigated",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `/**
 * External incident arrivals.
 *
 * This stochastic lambda models incidents raised independently of deployments,
 * such as infrastructure failures or customer-impacting issues. Each firing
 * creates one IncidentBeingInvestigated token, which then blocks the deployment
 * start gate via the inhibitor arc.
 */
return parameters.incident_rate;`,
        transitionKernelCode: `/**
 * Create one coloured Incident token.
 *
 * Severity is sampled around the configured incident severity multiplier and
 * clamped to [0.05, 1]. Higher-severity incidents resolve more slowly in the
 * Close Incident transition, so this sampled attribute affects later dynamics.
 */
const rawSeverity = Distribution.Gaussian(0.45 * parameters.incident_severity_multiplier, 0.2);
return {
  IncidentBeingInvestigated: [
    {
      severity: rawSeverity.map(s => Math.max(0.05, Math.min(1, s))),
      age: 0,
    },
  ],
};`,
        x: 450,
        y: 585,
      },
      {
        id: "transition__start-deployment",
        name: "StartDeployment",
        title: "Start Deployment",
        description:
          "The safety gate: takes one queued release into the deployment lane, but only while no incident is open and no other deployment is running (both enforced by inhibitor arcs).",
        inputArcs: [
          {
            placeId: "place__deployment-ready",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "place__incident-being-investigated",
            weight: 1,
            type: "inhibitor",
          },
          {
            placeId: "place__deployment-in-progress",
            weight: 1,
            type: "inhibitor",
          },
        ],
        outputArcs: [
          {
            placeId: "place__deployment-in-progress",
            weight: 1,
          },
        ],
        lambdaType: "predicate",
        lambdaCode: `/**
 * Safety-gated deployment start.
 *
 * The boolean logic is intentionally simple: if the transition is enabled by
 * the Petri-net arcs, it may fire. The important behaviour is in the arcs:
 * - DeploymentReady is a standard input arc, so one queued deployment is consumed.
 * - IncidentBeingInvestigated is an inhibitor arc, so any active incident blocks firing.
 * - DeploymentInProgress is an inhibitor arc, so only one deployment may run at a time.
 */
return true;`,
        transitionKernelCode: `/**
 * Move a deployment from the ready queue into the in-progress lane.
 *
 * The deployment's size and risk are preserved. Age is reset to zero so the
 * in-progress visualizer and downstream completion/failure logic can interpret
 * age as time spent running rather than time spent waiting in the queue.
 */
const deployment = input.DeploymentReady[0];
return {
  DeploymentInProgress: [
    {
      size: deployment.size,
      risk: deployment.risk,
      age: 0,
    },
  ],
};`,
        x: 480,
        y: 0,
      },
      {
        id: "transition__finish-deployment",
        name: "FinishDeployment",
        title: "Finish Deployment",
        description:
          "The running deployment completes successfully; larger and riskier releases finish more slowly.",
        inputArcs: [
          {
            placeId: "place__deployment-in-progress",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "place__completed-deployments",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `/**
 * Successful deployment completion rate.
 *
 * The returned rate is in expected firings per simulation second for the
 * specific DeploymentInProgress token being considered. Larger deployments
 * complete more slowly, and risky deployments get a modest slowdown to represent
 * extra validation, caution, or late-stage friction.
 */
const deployment = input.DeploymentInProgress[0];
const sizePenalty = Math.max(0.25, deployment.size);
const riskPenalty = Math.max(0.15, 1 - deployment.risk * 0.45);
return parameters.deployment_finish_base_rate * riskPenalty / sizePenalty;`,
        transitionKernelCode: `/**
 * Record a successful deployment.
 *
 * The token's attributes are copied into CompletedDeployments so visualizers and
 * metrics can still inspect the size, risk, and elapsed run age of releases that
 * made it through the pipeline.
 */
const deployment = input.DeploymentInProgress[0];
return {
  CompletedDeployments: [
    {
      size: deployment.size,
      risk: deployment.risk,
      age: deployment.age,
    },
  ],
};`,
        x: 480,
        y: 165,
      },
      {
        id: "transition__close-incident",
        name: "CloseIncident",
        title: "Close Incident",
        description:
          "Resolves an open incident; higher-severity incidents take longer. Closing the last one reopens the deployment gate.",
        inputArcs: [
          {
            placeId: "place__incident-being-investigated",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "place__resolved-incidents",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `/**
 * Incident resolution rate.
 *
 * Each active incident is considered separately. High-severity incidents resolve
 * more slowly, because severity appears in the denominator. Once the final
 * incident leaves IncidentBeingInvestigated, the inhibitor arc on Start
 * Deployment no longer blocks the release gate.
 */
const incident = input.IncidentBeingInvestigated[0];
return parameters.incident_resolution_rate / Math.max(0.2, incident.severity);`,
        transitionKernelCode: `/**
 * Move an incident to the resolved archive.
 *
 * Severity and age are preserved so the resolved incident pile can show the
 * history of operational load, even though resolved incidents no longer block
 * deployments.
 */
const incident = input.IncidentBeingInvestigated[0];
return {
  ResolvedIncidents: [
    {
      severity: incident.severity,
      age: incident.age,
    },
  ],
};`,
        x: 930,
        y: 510,
      },
      {
        id: "transition__deployment-causes-incident",
        name: "DeploymentCausesIncident",
        title: "Deployment Causes Incident",
        description:
          "The failure outcome competing with Finish Deployment: the running release rolls back into the failed archive and opens a new incident whose severity scales with the release's risk.",
        inputArcs: [
          {
            placeId: "place__deployment-in-progress",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "place__failed-deployments",
            weight: 1,
          },
          {
            placeId: "place__incident-being-investigated",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `/**
 * Deployment failure / incident-generation rate.
 *
 * This is the competing stochastic outcome to Finish Deployment. Riskier and
 * larger deployments are more likely to fail, and the scenario-level risk
 * multiplier can make the whole release environment safer or more dangerous.
 * When this fires, the in-progress deployment is consumed and an incident is
 * opened, which then blocks future starts through the inhibitor arc.
 */
const deployment = input.DeploymentInProgress[0];
const risk = Math.max(0, Math.min(1, deployment.risk));
const size = Math.max(0.25, deployment.size);
return parameters.deployment_failure_base_rate * parameters.deployment_risk_multiplier * risk * size;`,
        transitionKernelCode: `/**
 * Turn a failed deployment into both an audit record and an active incident.
 *
 * The failed deployment is copied to FailedDeployments for counting and display.
 * A new Incident token is created with severity derived from deployment risk,
 * plus Gaussian noise. The severity is clamped to [0.05, 1] so incident handling
 * remains numerically stable and visually interpretable.
 */
const deployment = input.DeploymentInProgress[0];
const rawSeverity = Distribution.Gaussian(
  Math.min(1, 0.25 + deployment.risk * 0.65 * parameters.incident_severity_multiplier),
  0.12
);
return {
  FailedDeployments: [
    {
      size: deployment.size,
      risk: deployment.risk,
      age: deployment.age,
    },
  ],
  IncidentBeingInvestigated: [
    {
      severity: rawSeverity.map(s => Math.max(0.05, Math.min(1, s))),
      age: 0,
    },
  ],
};`,
        x: 450,
        y: 405,
      },
    ],
    types: [
      {
        id: "type__deployment",
        name: "Deployment",
        description:
          "A software release, described by its size (lognormal), risk in [0.02, 0.95], and age since creation or start.",
        iconSlug: "rocket",
        displayColor: "#2563eb",
        elements: [
          {
            id: "deployment__size",
            name: "size",
            type: "real",
          },
          {
            id: "deployment__risk",
            name: "risk",
            type: "real",
          },
          {
            id: "deployment__age",
            name: "age",
            type: "real",
          },
        ],
      },
      {
        id: "type__incident",
        name: "Incident",
        description:
          "An operational incident, described by its severity in [0.05, 1] (slower to resolve when higher) and age since it opened.",
        iconSlug: "alert-triangle",
        displayColor: "#dc2626",
        elements: [
          {
            id: "incident__severity",
            name: "severity",
            type: "real",
          },
          {
            id: "incident__age",
            name: "age",
            type: "real",
          },
        ],
      },
    ],
    differentialEquations: [
      {
        id: "dynamics__deployment_age",
        name: "DeploymentAge",
        title: "Deployment Age",
        colorId: "type__deployment",
        arity: 1,
        code: `// A simple clock: every deployment's age increases at rate 1 (size and risk
// are fixed at creation, so their derivatives are 0). Age is used to estimate
// progress in the deployment-lane visualizer.
return {
  size: 0,
  risk: 0,
  age: 1,
};`,
      },
      {
        id: "dynamics__incident_age",
        name: "IncidentAge",
        title: "Incident Age",
        colorId: "type__incident",
        arity: 1,
        code: `// Clock for incidents: age rises at rate 1 while severity stays fixed. Older,
// higher-severity incidents take longer to resolve in the Close Incident rate.
return {
  severity: 0,
  age: 1,
};`,
      },
    ],
    parameters: [
      {
        id: "param__deployment_creation_rate",
        name: "deployment_creation_rate",
        title: "Deployment Creation Rate",
        type: "real",
        defaultValue: "0.5",
      },
      {
        id: "param__incident_rate",
        name: "incident_rate",
        title: "Incident Rate",
        type: "real",
        defaultValue: "0.1",
      },
      {
        id: "param__incident_resolution_rate",
        name: "incident_resolution_rate",
        title: "Incident Resolution Rate",
        type: "real",
        defaultValue: "0.3",
      },
      {
        id: "param__deployment_finish_base_rate",
        name: "deployment_finish_base_rate",
        title: "Deployment Finish Base Rate",
        type: "real",
        defaultValue: "0.35",
      },
      {
        id: "param__deployment_failure_base_rate",
        name: "deployment_failure_base_rate",
        title: "Deployment Failure Base Rate",
        type: "real",
        defaultValue: "0.04",
      },
      {
        id: "param__deployment_risk_multiplier",
        name: "deployment_risk_multiplier",
        title: "Deployment Risk Multiplier",
        type: "real",
        defaultValue: "1",
      },
      {
        id: "param__mean_deployment_size",
        name: "mean_deployment_size",
        title: "Mean Deployment Size",
        type: "real",
        defaultValue: "1",
      },
      {
        id: "param__incident_severity_multiplier",
        name: "incident_severity_multiplier",
        title: "Incident Severity Multiplier",
        type: "real",
        defaultValue: "1",
      },
    ],
    metrics: [
      {
        id: "metric__successful_deployments",
        name: "SuccessfulDeployments",
        title: "Successful deployments",
        description:
          "Cumulative number of deployments that finished without causing an incident.",
        code: `return state.places.CompletedDeployments.count;`,
      },
      {
        id: "metric__failed_deployments",
        name: "FailedDeploymentCount",
        title: "Failed deployments",
        description:
          "Cumulative number of deployments that rolled back and opened an incident.",
        code: `return state.places.FailedDeployments.count;`,
      },
      {
        id: "metric__release_queue_length",
        name: "ReleaseQueueLength",
        title: "Release queue length",
        description: "How many deployments are waiting behind the safety gate.",
        code: `return state.places.DeploymentReady.count;`,
      },
      {
        id: "metric__active_incidents",
        name: "ActiveIncidents",
        title: "Active incidents",
        description:
          "Number of incidents currently blocking the deployment gate.",
        code: `return state.places.IncidentBeingInvestigated.count;`,
      },
      {
        id: "metric__deployment_gate_blocked",
        name: "DeploymentGateBlocked",
        title: "Deployment gate blocked",
        description:
          "Returns 1 when an incident or active deployment is preventing another deployment from starting; otherwise 0.",
        code: `const incidents = state.places.IncidentBeingInvestigated.count;
const inProgress = state.places.DeploymentInProgress.count;
return incidents > 0 || inProgress > 0 ? 1 : 0;`,
      },
      {
        id: "metric__failure_share",
        name: "FailureShare",
        title: "Failure share",
        description:
          "Share of completed-or-failed deployments that ended in failure.",
        code: `const failed = state.places.FailedDeployments.count;
const succeeded = state.places.CompletedDeployments.count;
const total = failed + succeeded;
return total === 0 ? 0 : failed / total;`,
      },
    ],
    scenarios: [
      {
        id: "scenario__baseline",
        name: "BaselineOperations",
        title: "Baseline operations",
        description:
          "Balanced deployment rate, moderate risk, and normal incident flow. Good starting point for explaining the inhibitor gate.",
        scenarioParameters: [
          {
            id: "scenario__baseline__param__deployment_rate",
            type: "real",
            name: "deployment_rate",
            default: 0.5,
          },
          {
            id: "scenario__baseline__param__incident_rate",
            type: "real",
            name: "incident_rate",
            default: 0.1,
          },
          {
            id: "scenario__baseline__param__risk_multiplier",
            type: "real",
            name: "risk_multiplier",
            default: 1,
          },
          {
            id: "scenario__baseline__param__mean_size",
            type: "real",
            name: "mean_size",
            default: 1,
          },
          {
            id: "scenario__baseline__param__resolution_rate",
            type: "real",
            name: "resolution_rate",
            default: 0.3,
          },
        ],
        parameterOverrides: {
          param__deployment_creation_rate: "scenario.deployment_rate",
          param__incident_rate: "scenario.incident_rate",
          param__deployment_risk_multiplier: "scenario.risk_multiplier",
          param__mean_deployment_size: "scenario.mean_size",
          param__incident_resolution_rate: "scenario.resolution_rate",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "deployment_rate",
                type: "real",
                expression: "0.5",
                exposed: true,
                optimize: null,
              },
              {
                name: "incident_rate",
                type: "real",
                expression: "0.1",
                exposed: true,
                optimize: null,
              },
              {
                name: "risk_multiplier",
                type: "real",
                expression: "1",
                exposed: true,
                optimize: null,
              },
              {
                name: "mean_size",
                type: "real",
                expression: "1",
                exposed: true,
                optimize: null,
              },
              {
                name: "resolution_rate",
                type: "real",
                expression: "0.3",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "param__deployment_creation_rate",
                expression: "scenario.deployment_rate",
                optimize: null,
              },
              {
                parameterId: "param__incident_rate",
                expression: "scenario.incident_rate",
                optimize: null,
              },
              {
                parameterId: "param__deployment_risk_multiplier",
                expression: "scenario.risk_multiplier",
                optimize: null,
              },
              {
                parameterId: "param__mean_deployment_size",
                expression: "scenario.mean_size",
                optimize: null,
              },
              {
                parameterId: "param__incident_resolution_rate",
                expression: "scenario.resolution_rate",
                optimize: null,
              },
            ],
            places: {},
          },
        },
      },
      {
        id: "scenario__incident_surge",
        name: "IncidentSurge",
        title: "Incident surge",
        description:
          "External incidents arrive quickly and block the deployment gate, causing the release queue to pile up.",
        scenarioParameters: [
          {
            id: "scenario__incident_surge__param__deployment_rate",
            type: "real",
            name: "deployment_rate",
            default: 0.5,
          },
          {
            id: "scenario__incident_surge__param__incident_rate",
            type: "real",
            name: "incident_rate",
            default: 0.35,
          },
          {
            id: "scenario__incident_surge__param__severity_multiplier",
            type: "real",
            name: "severity_multiplier",
            default: 1.25,
          },
          {
            id: "scenario__incident_surge__param__resolution_rate",
            type: "real",
            name: "resolution_rate",
            default: 0.22,
          },
        ],
        parameterOverrides: {
          param__deployment_creation_rate: "scenario.deployment_rate",
          param__incident_rate: "scenario.incident_rate",
          param__incident_severity_multiplier: "scenario.severity_multiplier",
          param__incident_resolution_rate: "scenario.resolution_rate",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "deployment_rate",
                type: "real",
                expression: "0.5",
                exposed: true,
                optimize: null,
              },
              {
                name: "incident_rate",
                type: "real",
                expression: "0.35",
                exposed: true,
                optimize: null,
              },
              {
                name: "severity_multiplier",
                type: "real",
                expression: "1.25",
                exposed: true,
                optimize: null,
              },
              {
                name: "resolution_rate",
                type: "real",
                expression: "0.22",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "param__deployment_creation_rate",
                expression: "scenario.deployment_rate",
                optimize: null,
              },
              {
                parameterId: "param__incident_rate",
                expression: "scenario.incident_rate",
                optimize: null,
              },
              {
                parameterId: "param__incident_severity_multiplier",
                expression: "scenario.severity_multiplier",
                optimize: null,
              },
              {
                parameterId: "param__incident_resolution_rate",
                expression: "scenario.resolution_rate",
                optimize: null,
              },
            ],
            places: {},
          },
        },
      },
      {
        id: "scenario__high_velocity",
        name: "HighDeploymentVelocity",
        title: "High deployment velocity",
        description:
          "A high release creation rate tests whether the single-deployment safety gate becomes the bottleneck.",
        scenarioParameters: [
          {
            id: "scenario__high_velocity__param__deployment_rate",
            type: "real",
            name: "deployment_rate",
            default: 1.2,
          },
          {
            id: "scenario__high_velocity__param__finish_rate",
            type: "real",
            name: "finish_rate",
            default: 0.45,
          },
          {
            id: "scenario__high_velocity__param__risk_multiplier",
            type: "real",
            name: "risk_multiplier",
            default: 1,
          },
          {
            id: "scenario__high_velocity__param__incident_rate",
            type: "real",
            name: "incident_rate",
            default: 0.08,
          },
        ],
        parameterOverrides: {
          param__deployment_creation_rate: "scenario.deployment_rate",
          param__deployment_finish_base_rate: "scenario.finish_rate",
          param__deployment_risk_multiplier: "scenario.risk_multiplier",
          param__incident_rate: "scenario.incident_rate",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "deployment_rate",
                type: "real",
                expression: "1.2",
                exposed: true,
                optimize: null,
              },
              {
                name: "finish_rate",
                type: "real",
                expression: "0.45",
                exposed: true,
                optimize: null,
              },
              {
                name: "risk_multiplier",
                type: "real",
                expression: "1",
                exposed: true,
                optimize: null,
              },
              {
                name: "incident_rate",
                type: "real",
                expression: "0.08",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "param__deployment_creation_rate",
                expression: "scenario.deployment_rate",
                optimize: null,
              },
              {
                parameterId: "param__deployment_finish_base_rate",
                expression: "scenario.finish_rate",
                optimize: null,
              },
              {
                parameterId: "param__deployment_risk_multiplier",
                expression: "scenario.risk_multiplier",
                optimize: null,
              },
              {
                parameterId: "param__incident_rate",
                expression: "scenario.incident_rate",
                optimize: null,
              },
            ],
            places: {},
          },
        },
      },
      {
        id: "scenario__risky_large_releases",
        name: "RiskyLargeReleases",
        title: "Risky large releases",
        description:
          "Larger, riskier releases take longer and more often create incidents, visibly closing the inhibitor gate.",
        scenarioParameters: [
          {
            id: "scenario__risky_large_releases__param__deployment_rate",
            type: "real",
            name: "deployment_rate",
            default: 0.45,
          },
          {
            id: "scenario__risky_large_releases__param__mean_size",
            type: "real",
            name: "mean_size",
            default: 1.8,
          },
          {
            id: "scenario__risky_large_releases__param__risk_multiplier",
            type: "real",
            name: "risk_multiplier",
            default: 1.75,
          },
          {
            id: "scenario__risky_large_releases__param__failure_base_rate",
            type: "real",
            name: "failure_base_rate",
            default: 0.07,
          },
          {
            id: "scenario__risky_large_releases__param__severity_multiplier",
            type: "real",
            name: "severity_multiplier",
            default: 1.4,
          },
        ],
        parameterOverrides: {
          param__deployment_creation_rate: "scenario.deployment_rate",
          param__mean_deployment_size: "scenario.mean_size",
          param__deployment_risk_multiplier: "scenario.risk_multiplier",
          param__deployment_failure_base_rate: "scenario.failure_base_rate",
          param__incident_severity_multiplier: "scenario.severity_multiplier",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "deployment_rate",
                type: "real",
                expression: "0.45",
                exposed: true,
                optimize: null,
              },
              {
                name: "mean_size",
                type: "real",
                expression: "1.8",
                exposed: true,
                optimize: null,
              },
              {
                name: "risk_multiplier",
                type: "real",
                expression: "1.75",
                exposed: true,
                optimize: null,
              },
              {
                name: "failure_base_rate",
                type: "real",
                expression: "0.07",
                exposed: true,
                optimize: null,
              },
              {
                name: "severity_multiplier",
                type: "real",
                expression: "1.4",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "param__deployment_creation_rate",
                expression: "scenario.deployment_rate",
                optimize: null,
              },
              {
                parameterId: "param__mean_deployment_size",
                expression: "scenario.mean_size",
                optimize: null,
              },
              {
                parameterId: "param__deployment_risk_multiplier",
                expression: "scenario.risk_multiplier",
                optimize: null,
              },
              {
                parameterId: "param__deployment_failure_base_rate",
                expression: "scenario.failure_base_rate",
                optimize: null,
              },
              {
                parameterId: "param__incident_severity_multiplier",
                expression: "scenario.severity_multiplier",
                optimize: null,
              },
            ],
            places: {},
          },
        },
      },
    ],
  },
};
