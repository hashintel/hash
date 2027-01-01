export const statusProgressSteps = [
  0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95,
  100,
] as const;

type Step = (typeof statusProgressSteps)[number];

export const mapStatusProgress = <Value>(valueFor: (percent: Step) => Value) =>
  Object.fromEntries(
    statusProgressSteps.map((percent) => [
      `statusProgress${percent}`,
      valueFor(percent),
    ]),
  ) as Record<`statusProgress${Step}`, Value>;
