/**
 * How much the hint reads. It runs without yielding, so these bound its
 * work: before it reads a part of what the caller sends, it measures that
 * part by what its passes will touch, and past a budget it leaves the part
 * out and says so. Lengths are in UTF-16 code units, as `String.length`
 * counts them.
 */

/**
 * The most of the message the hint reads. It bounds the tagger's and the
 * parse's work. Each earlier message, claim and reply the hint reads is cut
 * to it too, as is each claim and entity name sent to Jev.
 */
export const captureHintMaxChars = 4000;

/** The most spans the hint covers. */
export const captureHintMaxSpans = 64;

/**
 * The most known things, Ledger entities and net elements together, the
 * hint matches against the message. The Ledger's entities count here
 * whether or not {@link captureHintMaxEntities} lets the hint read them.
 */
export const captureHintMaxNames = 1000;

/**
 * The most characters of names the hint matches against the message: the
 * length of each name, whitespace runs taken as one space, summed over the
 * names short enough to fit in the covered message. A name longer than that
 * cannot match and is left out before this is counted.
 */
export const captureHintMaxNameChars = 30_000;

/**
 * The longest a Ledger entity's or net element's name, or a parameter's
 * variable name, is shown in the hint; a longer one is shown to this length
 * and ends in `…`.
 */
export const captureHintMaxShownChars = 1000;

/**
 * The most Ledger entities the hint reads, the newest first. Each counts
 * once whatever its fields.
 */
export const captureHintMaxEntities = 600;

/**
 * The most characters of Ledger entities the hint reads, the newest first:
 * the length of each entity's name and address.
 */
export const captureHintMaxEntityChars = 15_000;

/** The most Ledger claims the hint reads, the newest first. */
export const captureHintMaxClaims = 1000;

/**
 * The most characters of Ledger claims the hint reads, the newest first:
 * each claim's text up to {@link captureHintMaxChars}, and the length of
 * its address and of every address in its `entities` and `supersedes`.
 */
export const captureHintMaxClaimChars = 100_000;

/** The most Ledger reflections the hint reads, the newest first. */
export const captureHintMaxReflections = 100;

/**
 * The most characters of Ledger reflections the hint reads, the newest
 * first: the length of each reflection's address and of every net element
 * id and claim address it names.
 */
export const captureHintMaxReflectionChars = 25_000;

/**
 * The most characters of earlier messages from the person the hint reads to
 * find who they are, the first message first: each message's text parts as
 * stored, host context included. A message longer than what is left is not
 * read; the person's previous message, which Jev reads, is not read when
 * longer than this.
 */
export const captureHintMaxEarlierChars = 512_000;

/**
 * The most a net may measure for the hint to read it: one for every value,
 * array and object in it, one for every key, and the length of every string
 * and every key. Counted in one walk that stops once past it.
 */
export const captureHintMaxNetSize = 100_000;

/**
 * The most elements in a net the hint reads: places, transitions, types,
 * equations, parameters, component instances, metrics and scenarios,
 * components' included. Counted only once the net is within
 * {@link captureHintMaxNetSize}.
 */
export const captureHintMaxNetElements = 1000;

/** The most scenarios in a net the hint reads. */
export const captureHintMaxNetScenarios = 50;

/**
 * The most questions Jev is asked about which Ledger entity a span refers
 * to: the entities read times the spans covered. Past it, Jev is asked
 * about no entity.
 */
export const captureHintMaxJevEntityQuestions = 6000;

/** The most open claims Jev is asked about, the newest first. */
export const captureHintMaxJevOpenClaims = 200;

/**
 * The most characters of open claims Jev is asked about, the newest first:
 * each claim's text up to {@link captureHintMaxChars}.
 */
export const captureHintMaxJevOpenClaimChars = 40_000;

/** The most requests the hint sends Jev for one message; past it, none. */
export const captureHintMaxJevRequests = 12;

/**
 * The most tokens, by the hint's own estimate, of all the requests the hint
 * sends Jev for one message; past it, none.
 */
export const captureHintMaxJevTokens = 500_000;
