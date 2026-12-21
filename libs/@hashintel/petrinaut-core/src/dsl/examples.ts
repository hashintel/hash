/**
 * Nets written in the DSL by hand: what a host offers to load, and the
 * reference for what the language reads. Their test parses, checks and
 * compiles each one.
 */

export type DslExample = {
  id: string;
  title: string;
  description: string;
  text: string;
};

const epidemic = `net "SIR epidemic" {
  description: "People move from susceptible to infected to recovered."
}

parameter infection_rate = 0.3
parameter recovery_rate = 0.1 {
  title: "Recovery rate"
}

place Susceptible
place Infected
place Recovered

// Contact between one susceptible and one infected person infects the first.
transition Infection: Susceptible, Infected -> 2 Infected {
  rate {
    return parameters.infection_rate * input.Susceptible.count * input.Infected.count / 1000;
  }
}

transition Recovery: Infected -> Recovered {
  rate { return parameters.recovery_rate * input.Infected.count; }
}

metric Population = Susceptible + Infected + Recovered
metric InfectedShare = ROUND(RATIO(Infected, Population) * 100) {
  description: "Percent of the population infected."
}

constraint OutbreakContained = ALWAYS(Infected < 500)
constraint EpidemicEnds = EVENTUALLY(Infected == 0)

scenario SmallOutbreak {
  title: "Small outbreak"
  Susceptible = 990
  Infected = 10
}

scenario FastSpread {
  title: "Fast spread"
  Susceptible = 950
  Infected = 50
  infection_rate = 0.6
}
`;

const coffeeCounter = `net "Coffee counter"

parameter arrival_rate = 1.2
parameter service_rate = 0.5

// Ten customers at most: past that, newcomers walk away.
place Waiting {
  capacity: 10
  description: "Customers waiting to order."
}
place Baristas
place Serving
place Served

transition Arrive: () -> Waiting {
  rate { return parameters.arrival_rate; }
}

// Taking an order is quick: a free barista picks up the next customer.
transition Begin: Waiting, Baristas -> Serving {
  rate: 20
}

transition Finish: Serving -> Served, Baristas {
  rate { return parameters.service_rate; }
}

metric QueueLength = Waiting
metric BusyShare = RATIO(Serving, Serving + Baristas)

constraint QueueStaysShort = ALWAYS(Waiting <= 8)

scenario MorningRush {
  title: "Morning rush"
  Waiting = 6
  Baristas = 2
}
`;

const supportDesk = `net "Support desk"

// A token type says what each token carries.
type Ticket [color: #f59e0b] {
  age: Real
  urgent: Boolean
}

parameter arrival_rate = 2
parameter handling_rate = 1.5

// A place names the type of its tokens after a colon.
place Inbox: Ticket {
  description: "Tickets nobody has picked up yet."
}
place Agents
place InProgress: Ticket
place Closed

transition Arrive: () -> Inbox {
  rate { return parameters.arrival_rate; }
  kernel {
    return { Inbox: [{ age: 0, urgent: false }] };
  }
}

// An agent takes a ticket, and the ticket keeps what it carries.
transition PickUp: Inbox, Agents -> InProgress {
  rate: 10
  kernel {
    return { InProgress: [input.Inbox[0]] };
  }
}

transition Close: InProgress -> Closed, Agents {
  rate { return parameters.handling_rate; }
}

metric Backlog = Inbox + InProgress
metric UrgentWaiting = FILTER(Inbox, .urgent).count
metric OldestTicket = MAX(Inbox, .age)

constraint BacklogBounded = ALWAYS(Backlog <= 20)

scenario Monday {
  Agents = 3
  Inbox = [
    { age: 4, urgent: true },
    { age: 1, urgent: false },
  ]
}
`;

const satellites = `net "Satellites in orbit" {
  description: "Satellites launch into orbit around a planet. Gravity moves them, and one that comes too close crashes."
}

// A satellite carries where it is and how it moves.
type Satellite [color: #1e90ff] {
  x: Real
  y: Real
  direction: Real
  velocity: Real
}

parameter planet_radius = 50
parameter crash_threshold = 5
parameter gravitational_constant = 400000
parameter altitude = 40
parameter launch_rate = 0.5
parameter initial_velocity = 67

// A differential equation over the tokens of a type: what it returns is how
// fast each dimension of a token changes.
dynamics Orbit: Satellite {
  derivative {
    const mu = parameters.gravitational_constant;
    const { x, y, direction, velocity } = token;
    const r = Math.hypot(x, y);
    // Gravity pulls toward the planet, at the origin.
    const ax = (-mu * x) / (r * r * r);
    const ay = (-mu * y) / (r * r * r);
    return {
      x: velocity * Math.cos(direction),
      y: velocity * Math.sin(direction),
      direction: (-ax * Math.sin(direction) + ay * Math.cos(direction)) / velocity,
      velocity: ax * Math.cos(direction) + ay * Math.sin(direction),
    };
  }
}

// The tokens of a place move by the equations it lists.
place Space: Satellite {
  dynamics: Orbit
  description: "Satellites in orbit."
}
place Debris: Satellite

transition Launch: () -> Space {
  rate { return parameters.launch_rate; }
  kernel {
    const distance = parameters.planet_radius + parameters.altitude;
    const angle = Distribution.Uniform(0, Math.PI * 2);
    return {
      Space: [{
        x: angle.map((a) => Math.cos(a) * distance),
        y: angle.map((a) => Math.sin(a) * distance),
        direction: Distribution.Uniform(0, Math.PI * 2),
        velocity: Distribution.Gaussian(parameters.initial_velocity, parameters.initial_velocity * 0.1),
      }],
    };
  }
}

transition Crash: Space -> Debris {
  guard {
    const { x, y } = input.Space[0];
    return Math.hypot(x, y) < parameters.planet_radius + parameters.crash_threshold;
  }
  kernel {
    const { x, y } = input.Space[0];
    return { Debris: [{ x, y, direction: 0, velocity: 0 }] };
  }
}

metric InOrbit = Space
// Braces let an expression take lines of its own.
metric AverageRadius = {
  AVERAGE(Space, SQRT(.x * .x + .y * .y))
}

scenario ThreeInOrbit {
  title: "Three in orbit"
  Space = [
    { x: 90, y: 0, direction: 1.57, velocity: 67 },
    { x: -90, y: 0, direction: -1.57, velocity: 67 },
    { x: 0, y: 90, direction: 3.14, velocity: 67 },
  ]
}
`;

export const dslExamples: readonly DslExample[] = [
  {
    id: "epidemic",
    title: "SIR epidemic",
    description:
      "Places, two transitions with rates, metrics, constraints and scenarios.",
    text: epidemic,
  },
  {
    id: "coffee-counter",
    title: "Coffee counter",
    description: "A queue with a capacity, served by two baristas.",
    text: coffeeCounter,
  },
  {
    id: "support-desk",
    title: "Support desk",
    description:
      "Tokens that carry values: a token type, kernels and metrics over attributes.",
    text: supportDesk,
  },
  {
    id: "satellites",
    title: "Satellites in orbit",
    description:
      "Tokens a differential equation moves: dynamics on a place, a guard and a metric over attributes.",
    text: satellites,
  },
];
