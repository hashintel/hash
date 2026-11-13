# Examples

Petrinaut includes several built-in example nets accessible from the **hamburger menu** (top-left) under **Load example**. The SIR model is the simplest starting point; the Supply Chain with Disruption net is the most complex.

Bundled scenarios use the [ad-hoc scenario form](ad-hoc-scenarios.md), so you can edit their Variables, parameter overrides, and initial-state tables. Dynamic rows keep generated machine fleets and satellite constellations linked to their scenario parameters.

## SIR Epidemic Model

The classic Susceptible-Infected-Recovered compartmental model from epidemiology, implemented as a stochastic Petri net.

**Demonstrates:**

- **Stochastic firing rates** controlled by [global parameters](petri-net-extensions.md#global-parameters) (`infection_rate`, `recovery_rate`).
- **Arc weight > 1** -- the Infection transition consumes 1 Susceptible + 1 Infected and produces 2 Infected tokens, modelling the S+I -> 2I reaction. Its rate is a constant, so infection does not speed up or slow down with the population; the [SIR Mass-Action Model](#sir-mass-action-model) makes the rates follow the token counts.
- Simple parameter-driven lambdas: `parameters.infection_rate` and `parameters.recovery_rate`.
- An **Infected fraction** [metric](simulation.md) plotting the share of the population currently infected.
- Four **scenarios** spanning the epidemic threshold: _Seasonal Flu_ (R₀ ≈ 1.9), _High Virulence Outbreak_ (R₀ ≈ 12), _Contained Outbreak_ (R₀ < 1, dies out), and _Pandemic Wave_ (large population, R₀ ≈ 5).

**Suggested initial state:** pick a scenario and press Play -- each one seeds the Susceptible/Infected/Recovered populations from a configurable `population` and `infected_ratio`. To set it up by hand instead, all places are untyped, so just enter token counts (e.g. Susceptible **100**, Infected **1**, Recovered **0**) and watch the epidemic curve in the timeline.

**Bundled extras:** two scenarios -- **Seasonal Flu** (R₀ ≈ 1.5) and **High Virulence Outbreak** (R₀ ≈ 6) -- driven by `population` and `infected_ratio` scenario parameters. One metric, **Infected Fraction**, plots the share of the population currently infected.

**Key concepts:** [stochastic firing](petri-net-extensions.md#stochastic-rate), [parameters](petri-net-extensions.md#global-parameters), [arc weight](useful-patterns.md#arc-weight-for-multi-token-operations), [scenarios](scenarios.md).

<img width="1104" height="412" alt="SIR" src="https://github.com/user-attachments/assets/b8ad69cb-687c-452a-8394-d5100db3e198" />

## SIR Mass-Action Model

The SIR model with mass-action kinetics, as reaction networks define it: each transition fires at a rate constant times the token counts of its input places.

**Demonstrates:**

- **Rates that read token counts** -- Infection (`S + I -> 2I`) fires at `parameters.beta * input.Susceptible.count * input.Infected.count`, and Recovery (`I -> R`) at `parameters.gamma * input.Infected.count`. Infection slows as susceptibles run out, and the wave grows only while `beta * S / gamma > 1` (see [Reading input places](petri-net-extensions.md#reading-input-places)).
- **Rate constants as parameters** -- `beta` per susceptible-infected pair and `gamma` per infected individual, so `R₀ = beta * N / gamma` for a population of `N`.
- Two **scenarios** on either side of the epidemic threshold: _Outbreak_ (R₀ = 3 in a village of 100) and _Below threshold_ (R₀ = 0.8, the outbreak fades out).
- Two **metrics**: **Infected** and **Attack rate** (share of the population infected so far).

**Suggested initial state:** pick _Outbreak_, set the time step to 0.01 or less in Simulation Settings, and press Play. Compare with _Below threshold_, where the few initial cases recover before the disease spreads.

**Key concepts:** [reading input places](petri-net-extensions.md#reading-input-places), [mass-action rates](useful-patterns.md#mass-action-and-population-dependent-rates), [stochastic firing](petri-net-extensions.md#stochastic-rate), [scenarios](scenarios.md).

## Vaccination Campaign

The SIR model with two policy levers and a cost account, built as the model to optimize: a town of 1,000 seeded with 20 cases, a vaccination campaign whose coverage is set before the wave, and distancing that holds for its whole run.

**Demonstrates:**

- **Parameter-driven rates** -- Infection fires at `infection_rate` scaled by `(1 - contact_reduction)` and by `(1 - vaccine_efficacy × vaccination_coverage)`, the share of contacts that land on an unprotected person; Recovery fires at `recovery_rate`. The wave persists while the scaled infection rate exceeds the recovery rate and dies out below it.
- **Scenario parameters wired to the initial state and the rates** -- the _Winter wave_ scenario seeds `Vaccinated` from `vaccination_coverage` and overrides both lever parameters, so an optimization or a sweep over the levers changes the initial marking and the rates together.
- **An objective with an interior optimum** -- the **Total cost** [metric](simulation.md) charges every case at `case_cost` and each lever at a price quadratic in its intensity (`campaign_cost`, `distancing_cost`), so both levers have diminishing returns against a rising price. Over a 60-day horizon the cost is about 960 near a coverage of 0.45 and a contact reduction of 0.4, against 1,280 to 2,220 in the corners of the domain.
- **GPU-ready modelling** -- untyped places and rates that read only parameters, so an experiment measuring the **Infected** place's token count (**Built-in › Place tokens**) runs on the GPU backend as shipped. The model's expression metrics — **Total cost**, **Infected**, **Attack rate** — compile to the GPU too.
- Two further metrics -- **Infected** (the wave's curve, dying out or growing) and **Attack rate** (share of the population infected so far).

**Suggested initial state:** create an experiment on **Winter wave** with a max time of 60 and **Total cost** as a metric, flip **Optimize** on `vaccination_coverage` (0 to 0.9) and `contact_reduction` (0 to 0.8), choose **Minimize**, and the experiment opens searching: the Surface shows a valley along the epidemic threshold and the steps settle around a coverage of 0.45 and a contact reduction of 0.4 (see [Optimizing a sweep](experiments.md#optimizing-a-sweep)). To watch a single run instead, press Play and select the **Infected** metric in the timeline.

**Key concepts:** [stochastic firing](petri-net-extensions.md#stochastic-rate), [parameters](petri-net-extensions.md#global-parameters), [scenarios](scenarios.md), [optimization objectives](useful-patterns.md#optimization-objectives-metrics-that-read-parameters), [parameter sweeps](experiments.md#parameter-sweeps).

## Café Queue

A small service system: customers arrive, wait, are served by a limited staff pool, and leave. Built to run on the **GPU compute backend out of the box** — every place is untyped, and the interesting measurements are plain token counts.

**Demonstrates:**

- **GPU-ready modelling**: no typed tokens — create an experiment measuring **Waiting** or **Served** and the WebGPU simulator runs it as shipped.
- Rate parameters (`arrival_rate`, `begin_rate`, `service_rate`) a sweep can range over: the **Morning Rush** scenario exposes `arrival_rate` and `service_rate` as scenario parameters wired straight to the net's rates, so a two-parameter sweep explores under- and over-staffed regimes.
- A conserved staff pool (**FreeStaff** + **Serving** always totals the staff count).

**Suggested initial state:** pick **Morning Rush** and create an experiment measuring **Waiting** — flip the interval toggle on `arrival_rate` and `service_rate` (**Sweep** with the optimizer off, so the surface is yours to explore) and watch the queue-explosion boundary appear on the surface plot.

## Drone Patrol

A typed fleet of drones cycling between the hangar and the air: launch, drain battery while airborne, return, recharge. Built to exercise the **GPU backend's typed-token path out of the box** — kernels, continuous dynamics, and token-reading rates all compile to the shader.

**Demonstrates:**

- **Typed tokens with capacities**: both places declare `capacity: 16`, which the GPU uses to size its buffers and its metric histogram exactly, without a probe.
- **Kernels** writing every attribute of produced tokens (launch altitude sampled from a Gaussian; a recharge on return).
- **Continuous dynamics** on airborne drones (battery drains at `drain_rate`).
- **Token-reading rates**: launch tempo scales with the candidate drone's battery, and returns become more likely as the battery falls.
- The **Standard Patrol** scenario exposes `launch_rate` and `drain_rate` for sweeping.

**Suggested initial state:** pick **Standard Patrol** and create an experiment measuring **Airborne**; on the GPU, with the interval toggle on `launch_rate` and `drain_rate` (**Sweep** with the optimizer off), the fleet's equilibrium streams as a distribution.

## Supply Chain with Disruption

An end-to-end manufacturing and distribution network (loaded from the **Supply Chai with Disruption** menu item). Raw materials are sourced from two suppliers with different cost/reliability trade-offs, converted into finished goods by a factory machine that wears down over time, then sold to customers whose orders age, back-order, get fulfilled, or are cancelled.

**Demonstrates:**

- **Multiple typed places** -- `Shipment` (`eta`, `risk_score`, `source`, `cost`), `Customer order` (`age`, `priority`, `promised_lead_time`), `Production batch` (`processing_left`, `quality`, `source_mix`, `cost`), and `Factory machine` (`health`, `wear`).
- **Supplier disruption and recovery** -- each supplier toggles between `Available` and `Down` places via stochastic disruption/recovery transitions, so sourcing capacity changes over the run.
- **Continuous dynamics on several places** -- shipment ETA countdown, order aging, batch processing countdown, and machine health/wear drift all advance via [differential equations](petri-net-extensions.md#differential-equations-dynamics).
- **Distributions for sampling** -- `Distribution.Gaussian` for lead times, processing times, and quality, and `Distribution.Uniform` for risk scores and VIP/priority draws, often combined with `.map()` to clamp or derive values.
- **Competing predicate transitions** -- inbound shipments are received vs. damaged, production batches pass vs. fail quality, and outbound shipments are delivered vs. lost.
- **Backorder loop with an inhibitor arc** -- aging open orders convert to backorders, which are fulfilled from replenished stock or cancelled.
- **Custom SVG [visualizers](petri-net-extensions.md#visualizer)** on five places: inbound lanes, factory work-in-process, the customer queue, backorder heat, and last-mile deliveries.
- **[Metrics](simulation.md)** -- service level, customer pressure, stock position, inbound pipeline size, average inbound risk, factory availability, scrap fraction, suppliers down, and average waiting order age.
- **Five built-in scenarios** -- _Balanced dual source_ (baseline), _Demand surge and port congestion_, _Reliable supplier outage_, _Low-cost sourcing strategy_, and _Resilience investment_.

**Suggested initial state:** pick a scenario from the scenario panel and press Play -- each scenario seeds initial raw materials and finished goods and wires the relevant parameters, so no manual token placement is needed. Start with _Balanced dual source_, then try _Demand surge and port congestion_ to watch the customer queue and backorder visualizers fill up.

**Key concepts:** [types](petri-net-extensions.md#typed-vs-untyped-places), [distributions](petri-net-extensions.md#distributions), [competing transitions](useful-patterns.md#competing-transitions--routing), [inhibitor arcs](petri-net-extensions.md#inhibitor-arcs), [visualizers](petri-net-extensions.md#visualizer).

<img width="1439" height="747" alt="suppy-chain-with-disruption" src="https://github.com/user-attachments/assets/7ae913db-cfbd-4dd9-bd50-1672c17f2444" />

## Supply Chain Profit

A deliberately compact single-stage supply chain (loaded from the **Supply Chain Profit** menu item) framed as a profit-maximization problem. Raw inventory is replenished by a reorder policy, converted into finished goods by production, and sold to arriving customer demand; demand that arrives while finished-goods stock is empty is lost to a stockout. Unlike the disruption model, every place is untyped -- the model is about token counts, firing rates, and an economic objective rather than per-token attributes.

**Demonstrates:**

- **Untyped places throughout** -- `RawInventory`, `FinishedGoods`, `CustomerDemand`, `SoldOrders`, and `LostSales` are tracked purely by token count, so initial state is entered as plain numbers.
- **Source transitions** -- "Replenish raw inventory" and "Customer demand arrives" have no input arcs, injecting raw materials and demand at [stochastic rates](petri-net-extensions.md#stochastic-rate) that depend on the decision parameters.
- **Arc weight for batching** -- replenishment adds a batch of 10 raw tokens at once via an output arc of weight 10.
- **Competing outcomes with an inhibitor arc** -- "Sell order" consumes a finished good plus a demand token, while "Demand lost to stockout" fires only when `FinishedGoods` is empty (inhibitor arc), so demand is either sold or lost.
- **An economic objective encoded as a [metric](simulation.md)** -- the `Profit` metric reads decision parameters directly (selling price, production rate, marketing spend, expedited-shipping fraction) and nets revenue against fulfilment, holding, backlog, stockout, and policy costs; a `Service level` metric tracks the share of demand sold rather than lost.
- **Six operational decision parameters** -- production rate, reorder threshold, batch size, selling price, expedited-shipping fraction, and marketing spend -- plus a market `demand_multiplier`, all exposed for tuning.
- **Four built-in scenarios** -- _Baseline with enough stock_, _Demand surge with enough stock_, _Baseline without stock_, and _Demand surge without stock_ -- pairing baseline vs. surge demand with a stocked vs. empty start. Scenario defaults sit deliberately near, but not at, the profit optimum.

**Suggested initial state:** pick a scenario from the scenario panel and press Play. _Baseline with enough stock_ seeds `RawInventory` **200** and `FinishedGoods` **100**; the _without stock_ variants start empty and let you watch stockouts and lost sales build before replenishment catches up. Select the `Profit` metric in the timeline to compare policies. Because the policy costs are charged per observation, compare runs at the same simulation horizon.

**Optimization:** the profit objective and its decision parameters make this the model used to demonstrate parameter search. To find a profitable policy in the editor, create an [experiment](experiments.md) on one of the scenarios, turn on **Sweep** for `production_rate`, `reorder_threshold`, and `batch_size`, check **Start optimizer immediately**, add the `Profit` metric with **Maximize**, and click **Optimize**. The remaining levers hold at the experiment's values while the optimizer searches. See [Optimizing a sweep](experiments.md#optimizing-a-sweep).

**Key concepts:** [source transitions](useful-patterns.md#source-transitions-exogenous-arrivals), [inhibitor arcs](petri-net-extensions.md#inhibitor-arcs), [competing transitions](useful-patterns.md#competing-transitions--routing), [optimization objectives](useful-patterns.md#optimization-objectives-metrics-that-read-parameters), [scenarios](scenarios.md).

<!-- TODO: add a screenshot of the Supply Chain Profit Optimization example net. -->

## Deployment Pipeline

A software release process with a safety gate and an incident feedback loop. Deployments and incidents arrive at stochastic rates; deployments may only start when no incident is open and no other deployment is running, and risky releases can themselves cause incidents that close the gate.

**Demonstrates:**

- **Inhibitor arcs** -- "Start Deployment" has inhibitor arcs from "IncidentBeingInvestigated" and "DeploymentInProgress", preventing new deployments while an incident is open or another deployment is running (single-deployment safety gate).
- **Source transitions** -- "Create Deployment" and "Incident Raised" have no input arcs, modelling Poisson arrivals at configurable rates.
- **Typed deployments and incidents** -- `Deployment` carries `size`, `risk`, and `age`; `Incident` carries `severity` and `age`, with both ages advanced by `age = 1` dynamics.
- **Distributions at creation** -- deployment `size` is `Distribution.Lognormal` and `risk`/`severity` are `Distribution.Gaussian`, clamped via `.map()` into sensible ranges.
- **State-dependent stochastic rates** -- larger and riskier deployments finish more slowly and fail more often; higher-severity incidents resolve more slowly.
- **Failure feedback loop** -- "Deployment Causes Incident" consumes the in-progress deployment, records it in FailedDeployments, and opens a new incident that then blocks the gate.
- **Custom SVG [visualizers](petri-net-extensions.md#visualizer)** on every place: release queue, incident bridge, deployment lane progress, and the completed/resolved/failed piles.
- **[Metrics](simulation.md)** -- successful deployments, failed deployments, release queue length, active incidents, a deployment-gate-blocked flag, and failure share.
- **Four built-in scenarios** -- _Baseline operations_, _Incident surge_, _High deployment velocity_, and _Risky large releases_.

**Suggested initial state:** no initial tokens needed -- all places can start empty. Pick a scenario (start with _Baseline operations_) and press Play; the source transitions generate deployments and incidents at the scenario's stochastic rates. Try _Risky large releases_ to watch the inhibitor gate close repeatedly as failures spawn incidents.

**Key concepts:** [inhibitor arcs](petri-net-extensions.md#inhibitor-arcs), [source transitions](useful-patterns.md#source-transitions-exogenous-arrivals), [mutual exclusion](useful-patterns.md#mutual-exclusion-with-inhibitor-arcs), [distributions](petri-net-extensions.md#distributions), [visualizers](petri-net-extensions.md#visualizer).

<img width="1070" height="550" alt="deployment-pipeline" src="https://github.com/user-attachments/assets/44999019-c5f1-4007-8bec-1625a2be213c" />

## Production with Machine Failure

A manufacturing system where machines produce goods, accumulate damage, break down, and are repaired by travelling technicians.

**Demonstrates:**

- **Multiple typed places** with three different types: Machine (`machine_damage_ratio`), MachineProducingProduct (`machine_damage_ratio`, `transformation_progress`), and Technician (`distance_to_site`).
- **Differential equations** on three places: production progress advancing, damage being repaired, and technicians travelling to the repair site.
- **Predicate guards** based on continuous state -- production completes when `transformation_progress >= 1`, repair finishes when `machine_damage_ratio <= 0`, technician arrives when `distance_to_site <= 0`.
- **Competing outcomes** -- "Production Success" (predicate) vs "Machine Fail" (stochastic with rate `machine_damage_ratio ** 100`, increasing sharply with accumulated damage).
- **[Metrics](simulation.md)** -- good products, defective products, yield, machines down, and average machine damage.
- A **Default Production** scenario with configurable raw material, machine count, and initial machine damage.

**Suggested initial state:** load the _Default Production_ scenario and press Play; it seeds the raw material and machine pool for you. To set it up by hand instead:

| Place             | Tokens | Values                         |
| ----------------- | ------ | ------------------------------ |
| RawMaterial       | 100    | (untyped)                      |
| AvailableMachines | 3      | `machine_damage_ratio: 0` each |

All other places start empty. "Start Production" will immediately consume a raw material and an available machine to begin.

**Bundled extras:** one scenario, **Default Production**, with scenario parameters `raw_material`, `machines_count`, and `initial_machine_damage`. Use it to compare runs without retyping the initial marking.

**Key concepts:** [dynamics](petri-net-extensions.md#differential-equations-dynamics), [resource pools](useful-patterns.md#resource-pools), predicate vs stochastic on competing transitions, [scenarios](scenarios.md).

<img width="1223" height="611" alt="production-machines" src="https://github.com/user-attachments/assets/f9b058a2-6eef-4b0f-880b-09ae45921729" />

## Probabilistic Satellite Launcher

An orbital mechanics simulation: satellites are continuously launched into orbit around a central body and can collide with each other or crash into the planet, becoming debris.

**Space** is the default starting place, so it is pre-selected when configuring a new scenario's initial tokens.

**Demonstrates:**

- **Continuous dynamics** -- a gravitational ODE computes acceleration and updates each satellite's position (`x`, `y`) and motion (`direction`, `velocity`) every step.
- **Custom place visualization** -- an SVG [visualizer](petri-net-extensions.md#visualizer) renders the planet, satellite positions, and velocity vectors in the properties panel.
- **Source transition with stochastic rate** -- "LaunchSatellite" has no inputs and fires at `launch_rate`, injecting new satellites into orbit.
- **`Distribution.Uniform` and `Distribution.Gaussian`** in the launch kernel for randomized initial conditions.
- **`Distribution.map()` for coordinate conversion** -- a uniform launch angle is sampled once, then `.map()` derives both `x` (cosine) and `y` (sine) from the same underlying sample for a coherent polar-to-cartesian position.
- **Predicate transitions based on geometry** -- "Collision" checks the distance between two satellites and "Crash" checks distance from the planet's surface, routing tokens to the Debris place.
- **Arc weight 2** on the "Collision" transition -- it consumes two satellites from the Space place at once to evaluate pairwise proximity.
- **Scenarios** -- _Moon Orbit_ (low gravity, gentle arcs) and _Earth Orbit_ (high orbital velocities, frequent launches) preconfigure the gravitational constant, planet radius, and launch parameters. _Pre-deployed Constellation_ uses a dynamic row in the [ad-hoc scenario form](ad-hoc-scenarios.md) to build a ring of satellites from two scenario parameters (`number_of_satellites`, `initial_altitude`). Each satellite starts tangentially at circular-orbit speed, so the whole ring stays in orbit from the first frame.
- **[Metrics](simulation.md)** -- satellites in orbit, debris objects, average orbital radius, and average orbital speed. Its **Average orbital radius** and **Average orbital speed** metrics reduce over the satellites' attributes and compile to the GPU as loops.

**Suggested initial state:** no initial tokens needed -- pick a scenario (e.g. _Earth Orbit_) and press Play. The "LaunchSatellite" source transition creates satellites with randomized orbital positions and velocities. Select the Space place and open the visualizer preview to watch the orbits fill up. The velocity for a roughly circular orbit at radius `r` is approximately `sqrt(gravitational_constant / r)`.

**Bundled extras:** five scenarios -- **Moon Orbit**, **Earth Orbit**, **Mars Orbit**, and **Solar Orbit** tune the physical constants for very different orbital regimes, and **Pre-deployed Constellation** starts with a configurable ring of satellites already in orbit (its initial state is editable as a dynamic row). Switch between them in Simulation Settings to compare.

**Key concepts:** [dynamics](petri-net-extensions.md#differential-equations-dynamics), [visualizers](petri-net-extensions.md#visualizer), [source transitions](useful-patterns.md#source-transitions-exogenous-arrivals), [distributions and `.map()`](petri-net-extensions.md#distributions), [arc weight](useful-patterns.md#arc-weight-for-multi-token-operations), [scenarios](scenarios.md).

<img width="1106" height="320" alt="probabilistic-satellites" src="https://github.com/user-attachments/assets/e696a4f7-f61a-4b8b-9b34-1598a7190376" />

## Satellites with Attraction

The [Probabilistic Satellite Launcher](#probabilistic-satellite-launcher) with one change: the satellites pull on each other. The Space place composes two equations, and the constellation drifts as every pair attracts.

**Demonstrates:**

- **An equation over two tokens** -- _Mutual Attraction_ couples every pair of satellites: `const [a, b] = tokens;` and an array of two derivative objects, one per satellite, so the pull is symmetric. The `attraction_constant` parameter sets its strength.
- **Composed dynamics** -- the Space place lists the one-token orbit equation and the attraction after it; their derivatives are summed every step. See [composing equations](petri-net-extensions.md#composing-equations).
- Everything else -- launches, collisions, crashes, the visualizer, the metrics and the five scenarios -- is the launcher's.

**Suggested initial state:** pick **Pre-deployed Constellation** and press Play: the ring starts in circular orbits and the attraction draws neighbours together until pairs collide. Raise `attraction_constant` to see it sooner, or lower it toward 0 to recover the launcher's orbits. This net runs on the CPU: the GPU backend does not integrate composed dynamics.

**Key concepts:** [equations over several tokens](petri-net-extensions.md#equations-over-several-tokens), [composing equations](petri-net-extensions.md#composing-equations), [visualizers](petri-net-extensions.md#visualizer), [scenarios](scenarios.md).

## Planets and Satellites

An n-body gravity simulation. A sun, planets of different masses and sizes, a moon and satellites are all tokens of one **Body** type in one **Space** place, and every body pulls on every other.

**Demonstrates:**

- **Two composed equations** -- _Motion_ couples one token and moves each body by its velocity; _Gravity_ couples two tokens and is Newton's law for the pair, `G · m / d²` toward each other, softened so a near miss stays finite. The simulator applies Gravity to every pair of bodies and sums, so the planets perturb each other and the moon follows its planet. See [composing equations](petri-net-extensions.md#composing-equations).
- **Units that make the numbers meaningful** -- distances are canvas units, masses arbitrary units, and `gravitational_constant` scales the speeds: a circular orbit at distance `r` around mass `M` has speed `√(G · M / r)`, which the scenario and the launch kernel both use.
- **Merging on contact** -- "Merge" consumes two bodies whose surfaces touch (arc weight 2) and produces one with their combined mass, the mass-weighted position, the momentum-conserving velocity and the volume-conserving radius (`∛(r₁³ + r₂³)`). The **Total mass** metric stays flat through merges while **Heaviest body** steps up.
- **A read arc that picks a planet** -- "Launch" reads one body without consuming it and fires at `launch_rate` only for a body at least `planet_mass_threshold` heavy and lighter than `star_mass_threshold`; its kernel places a satellite at `launch_altitude` above the planet, in a random direction, at the circular-orbit speed on top of the planet's own velocity.
- **Scenario variables doing the physics** -- _Sun, Two Planets and a Moon_ computes every orbital speed from `gravitational_constant` in the [ad-hoc scenario form](ad-hoc-scenarios.md)'s place variables, and gives the sun the recoil that keeps the system's total momentum at zero.
- **A visualizer at scale** -- bodies are drawn at their radius, coloured as star, planet or satellite by mass, with a heading tick on the small ones.

**Suggested initial state:** pick **Sun, Two Planets and a Moon**, set the playback speed to 10x or faster and press Play; select Space and open its visualizer to watch the planets circle the sun while the moon circles its planet and satellites appear. The orbits are slow in simulated time on purpose: the simulator integrates with a fixed step, and an orbit that turns through much more than a fraction of a degree per step spirals out. Even so the moon, on the fastest orbit, drifts off its planet after a few planet years; lower the time step for long runs. Raise `launch_rate` to crowd the orbits until satellites merge into each other or fall into a planet; lower `gravitational_constant` to loosen every orbit at once. This net runs on the CPU: the GPU backend takes one equation over one token per place.

**Key concepts:** [equations over several tokens](petri-net-extensions.md#equations-over-several-tokens), [composing equations](petri-net-extensions.md#composing-equations), [read arcs](petri-net-extensions.md#read-arcs), [arc weight](useful-patterns.md#arc-weight-for-multi-token-operations), [scenarios](scenarios.md), [visualizers](petri-net-extensions.md#visualizer).

## Bicycle Assembly

An [untimed](simulation.md#timed-and-untimed-nets) net with plain tokens. A workshop turns a stock of rims, tyres, frames and saddles into bicycles on a few workstands. Every transition is a Predicate that always holds and no place has dynamics, so nothing takes time: the run is a sequence of [steps](simulation.md#steps).

**Demonstrates:**

- **A run in steps** -- the simulator capsule reads **Step by step**, the toolbar reads **Step 3 of 10** and the Timeline's axis counts steps. Each transition fires at most once per step and what a step produces arrives at its end, so a part moves one stage per step.
- **Arc weight as a recipe** -- **FitWheels** takes two tokens from **Wheels** for one frame. **FitTyre** builds one wheel per step, so a bicycle is finished every other step.
- **A shared resource** -- **MountFrame** takes a token from **FreeStands** and **Finish** puts it back, so the workstands bound the work in progress.
- **The end of a run as the answer** -- the run ends at the first step in which nothing can fire. From **Morning Stock** that is after step 10, with 4 bicycles. What is left shows where the line stopped: one rim with no tyre, and a fifth frame holding a stand with one wheel and no saddle to come.
- **No chance at all** -- the net draws nothing at random, so every run of a scenario is the same run. An [experiment](experiments.md) over the stock needs one run per point.
- **A [visualizer](petri-net-extensions.md#visualizer) on every place, with no type** -- a place of this net holds a count and nothing else, so its visualizer draws that many of the part the place stands for: rims, tyres, wheels, frames, workstands, saddles, bicycles. A wheel is drawn as a tyre on a rim, and a bicycle with that frame, those wheels and that saddle, so a part can be followed into what it becomes. **OnStand** and **Rolling** show the frame lifted on its workstand, without wheels and then without a saddle. A stock that has run out says so in place of its parts.

**Suggested initial state:** pick **Morning Stock**, point at a place and click its eye button to keep its visualizer open; **Tyres**, **Wheels**, **Rolling**, **Saddles** and **Bicycles** tell most of the story. Press Play, then drag the scrubber: it moves one step at a time. At the end **Tyres** reads **Out of tyres**, **Saddles** reads **Out of saddles**, and **Wheels** shows the one wheel a frame cannot use alone. Raise `saddles` to 5 in the scenario parameters and the run still ends with 4 bicycles: the fifth frame is one wheel short. Raise `tyres` to 10 as well and it builds 5. **One Workstand** builds the same 4 bicycles in 14 steps.

**Key concepts:** [untimed nets](simulation.md#timed-and-untimed-nets), [predicates](petri-net-extensions.md#predicate), [arc weight](useful-patterns.md#arc-weight-for-multi-token-operations), [deadlock](simulation.md#deadlock), [visualizers](petri-net-extensions.md#visualizer), [scenarios](scenarios.md).

## Wheel Truing

An [untimed](simulation.md#timed-and-untimed-nets) net with typed tokens, whose runs differ from one seed to the next. A batch of freshly laced wheels goes over one truing stand until each wheel is within tolerance or has had its last pass. Each wheel is a **Wheel** token with its `runout`, the wobble of the rim in millimetres, and the `passes` it has had.

**Demonstrates:**

- **Chance without time** -- every transition is a Predicate, so the run is a sequence of [steps](simulation.md#steps). The chance is in a kernel: **TruingPass** draws the runout a pass leaves from `Distribution.Gaussian`, around a share of the runout the wheel came with, and clamps it with `.map()`.
- **Predicates that sort tokens** -- **Accept**, **Retrue** and **Reject** all take from **Measured**, and each reads the wheel: within `tolerance`, still out with passes left, or still out after `max_passes`. Exactly one holds for any wheel.
- **A loop that ends** -- **Retrue** sends a wheel back to **Laced** with its count of passes, and `max_passes` bounds the loop, so every run ends with each wheel in **Accepted** or **Rejected**.
- **A Stochastic simulation in steps** -- one run is one batch. Many runs give the expected yield by step: with **Batch of Six**, about 5 of the 6 wheels are accepted on average, within 25 steps. **Tight Tolerance** accepts fewer than 4.
- **A [visualizer](petri-net-extensions.md#visualizer) on every place** -- a wheel is drawn with the green ring its rim has to stay in. The ring is as wide as `tolerance` and centred on the hub, and the rim sits off the hub by the wheel's `runout`, so a wheel that is out of true looks it. Dots count the passes it has had. **Laced** shows the queue with the next wheel marked. **Measured** shows the wheel on the gauge, its runout on a scale against the tolerance, and which of Accept, Retrue and Reject takes it next. **Accepted** and **Rejected** show their racks, with the passes per wheel and the worst runout.
- **Metrics over typed tokens** -- **Yield** reads two token counts, and **Passes per accepted wheel** averages an attribute over the tokens of **Accepted**.
- **GPU-ready modelling** -- every place declares `capacity: 16`.

**Suggested initial state:** pick **Batch of Six**, point at **Measured** and click the eye button above it to keep the gauge open, then press Play to follow one batch, wheel by wheel. Open the other three places the same way and drag the windows apart. A Quick simulation always uses the same seed, so it replays the same batch: it ends after step 22 with 3 wheels accepted and 3 rejected. Then switch the mode to **Stochastic** and press Play: the Timeline shows the mean of **Accepted** and **Rejected** by step across 100 batches. Create an experiment with a sweep over `tolerance` to see the yield fall as the check tightens.

**Key concepts:** [untimed nets](simulation.md#timed-and-untimed-nets), [distributions](petri-net-extensions.md#distributions), [predicates](petri-net-extensions.md#predicate), [visualizers](petri-net-extensions.md#visualizer), [stochastic simulation](simulation.md#stochastic-simulation), [scenarios](scenarios.md).

## Examples with components

Seven examples are built from [components](composition.md). They are listed under **Load example** while **User settings → Labs → Net Components** is on. Open a component from the **Nets** panel to see inside it.

| Example                                         | Built from                              | Shows                                                                     |
| ----------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------- |
| [Parcel Sorting Line](#parcel-sorting-line)     | interfaces alone                        | three ports meeting at a dot, a default implementation for each interface |
| [Order Fulfilment](#order-fulfilment)           | interfaces alone                        | one interface, two implementations, chosen per instance                   |
| [Emergency Department](#emergency-department)   | one component, three instances          | a resource the instances share through a two-way port                     |
| [Traffic Corridor](#traffic-corridor)           | one component, three instances in a row | a component with a state of its own, a parameter set per instance         |
| [Assembly Plant](#assembly-plant)               | a component made of components          | fusions inside a component                                                |
| [Payment Processing](#payment-processing)       | a net with an interface used twice      | a different implementation behind each instance                           |
| [Wind Farm Maintenance](#wind-farm-maintenance) | a net with one interface                | swapping the default implementation to compare two policies               |

### Parcel Sorting Line

A sorting line whose root net holds no place and no transition: two feeders, a scale, a sorter and two docks, wired port to port.

**Demonstrates:**

- **A net of interfaces alone** -- **Feeder**, **Scale**, **Sorter** and **Dock** are [interfaces](composition.md#interfaces-and-implementations): ports and parameters with no body. Each has one implementation, **Belt Feeder**, **Inline Scale**, **Diverter** and **Loading Dock**, bound as the document's default.
- **A junction** -- both feeders and the scale share one belt. Three ports fused with no place of the net meet at a dot named **Belt**: click it to select the fusion, and drag another port onto it to add to it.
- **A parameter set on an instance** -- **Feeder B** runs at half the `feed_rate` of **Feeder A**.
- **Chance by competing rates** -- inside **Diverter**, **Pass** and **Divert** both take from **In**, and `heavy_share` splits `sort_rate` between them.

**What to try:** press Play, then open **Loading Dock** from the Nets panel: its **Loaded** place is where the parcels end up. Nothing moves on the root net, since every place is inside a component.

### Order Fulfilment

Orders are taken in, picked, packed, labelled and dispatched. The root net is five instances in a row, with no place of its own.

**Demonstrates:**

- **One interface, two implementations** -- **Pick**, **Pack** and **Label** are instances of **Stage**. **Manual Stage** holds an order in **InHand** while someone works on it; **Automated Stage** passes it straight through, four times as fast.
- **A choice per instance** -- the document's default for **Stage** is **Manual Stage**, and **Pack** chooses **Automated Stage** in its properties. The card of each instance names what it runs.
- **Links between two ports** -- with no place of the net to stand for it, each fusion carries a dot on its line.

**What to try:** select **Pick** and set its **Implementation** to **Automated Stage**, or change the **Default implementation** in the options of **Stage** in the Nets panel, and run again.

### Emergency Department

Patients wait, are treated in one of three bays, and are discharged.

**Demonstrates:**

- **One component, three instances** -- **Bay 1**, **Bay 2** and **Resus** are instances of **Treatment Bay**. All three are fused with the same three places of the net, so each fusion's lines meet at its place.
- **A shared resource** -- **Doctors** is the bay's two-way port: **Admit** takes a doctor from it and **Treat** gives the doctor back. With two doctors, one bay always waits.
- **An inhibitor arc as a lock** -- **Admit** waits while **InTreatment** holds a patient, so a bay treats one at a time.
- Two **scenarios**, _Evening Shift_ with two doctors and _Full Staff_ with three, and **Waiting** and **Discharged** [metrics](simulation.md).

**What to try:** run _Evening Shift_, then _Full Staff_, and compare **Waiting**.

### Traffic Corridor

Cars drive down a corridor of three intersections, with a stretch of road between each pair.

**Demonstrates:**

- **A component with a state of its own** -- inside **Intersection**, **PowerUp** turns the light green once, then **ToRed** and **ToGreen** take turns. **Cross** reads **Green** through a read arc, so cars cross without switching the light.
- **A chain** -- each stretch of road is a place of the net fused with the exit of one intersection and the approach of the next.
- **A parameter set per instance** -- `green_share` is the part of the cycle a light is green. **Main Street** is green a third of the time and holds the corridor up.

**What to try:** run _Rush Hour_ and watch **FirstStretch** fill. Raise `green_share` on **Main Street** and run again.

### Assembly Plant

Two assembly cells work side by side from one stock of raw parts.

**Demonstrates:**

- **Components inside components** -- a **Cell** holds two instances of **Station**, **Cut** and **Weld**, and the plant holds two cells.
- **Fusions inside a component** -- open **Cell**: its **In** and **Out** ports and its **Bench** are fused with the ports of the two stations.
- **A bottleneck** -- **Cut** works at one and a half times the pace of **Weld**, so parts pile up on each cell's **Bench**.

**What to try:** run _Morning Delivery_ and watch **Finished**. Open **Cell** and set the `pace` of **Weld** to match **Cut**.

### Payment Processing

Payment requests go to a primary gateway, and what it declines goes to a fallback.

**Demonstrates:**

- **An interface in a net of places and transitions** -- **Checkout**, **Requests**, **Retry**, **Paid** and **Failed** are the net's own. **Primary** and **Fallback** are two instances of the interface **Gateway**.
- **A different implementation behind each instance** -- **Card Network** is the document's default, and **Fallback** chooses **Bank Transfer**, which holds a request in **Pending** until the bank settles it.
- **Fusions of three** -- **Paid** is fused with the **Approved** port of both gateways, and **Retry** with the **Declined** port of one and the **Requests** port of the other.

**What to try:** press Play and compare **Paid** with **Failed**. Give **Fallback** the **Card Network** too, and see more requests fail.

### Wind Farm Maintenance

Turbines fail and a repair crew brings them back.

**Demonstrates:**

- **Two policies behind one interface** -- **Repair Crew** has two implementations. **Own Crew** repairs one turbine at a time; **Contractors** work on every failed turbine at once and take three times as long on each.
- **Rates that grow with a count** -- **Fail** fires at `failure_rate` times the turbines in **Running**, and the contractors' **Repair** at a rate times the turbines **Assigned**, both read from `input.<Place>.count`.
- **Swapping an implementation** -- the net is wired against the interface, so changing the **Default implementation** of **Repair Crew** changes nothing else.

**What to try:** run _Twenty Turbines_ and note **Running**: about fourteen. Set the default implementation of **Repair Crew** to **Contractors** in the Nets panel and run again: about seventeen.

**Key concepts:** [components and instances](composition.md#components-and-instances), [fusing places](composition.md#fusing-places), [interfaces and implementations](composition.md#interfaces-and-implementations).
