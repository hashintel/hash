/**
 * How much the hint reads. It runs without yielding, so these bound its
 * work; past one, it leaves that part out and says so. Lengths are in UTF-16
 * code units, as `String.length` counts them.
 */

/**
 * The most of the message the hint reads. It bounds the tagger's and the
 * parse's work. Each earlier message, claim and reply the hint reads is cut
 * to it too.
 */
export const captureHintMaxChars = 4000;

/**
 * The most spans the hint covers. Jev is asked questions of every span, so
 * this bounds its requests.
 */
export const captureHintMaxSpans = 64;

/**
 * The most known things, Ledger entities and net elements together, the
 * hint matches against the message.
 */
export const captureHintMaxNames = 2000;

/**
 * The most Ledger entities Jev is asked about. It is asked of each span
 * whether it refers to each entity, so this bounds its questions and the
 * work of building and reading them; past it, Jev is asked about none.
 */
export const captureHintMaxJevEntities = 300;

/**
 * The most elements in a net the hint reads: places, transitions, types,
 * equations, parameters, component instances, metrics and scenarios,
 * components' included.
 */
export const captureHintMaxNetElements = 1000;

/**
 * The most text in a net the hint reads: the length of all its strings
 * (code, names and values), with each other value counted as one.
 */
export const captureHintMaxNetChars = 200_000;

/** The most scenarios in a net the hint reads. */
export const captureHintMaxNetScenarios = 50;
