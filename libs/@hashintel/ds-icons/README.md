# @hashintel/ds-icons

Animated SVG icons with adjustable stroke weight, subtle action hints, state transitions and configurable motion.

## Install

```sh
npm install @hashintel/ds-icons
```

Peer dependencies: `react` and `react-dom` (19+).

## Usage

```tsx
import { HashIconProvider, PlayIcon } from "@hashintel/ds-icons";

<HashIconProvider size={20} weight={500}>
  <PlayIcon aria-label="Play" />
</HashIconProvider>;
```

`HashIcon` renders any icon by `name`; the `*Icon` components are fixed-name shortcuts. `hashIconNames` lists every name.

The provider's `enabled` prop only sets the value `useHashIconPackEnabled` returns. Icons render either way; a host uses it to decide whether to swap its own icons for these.

`hashIconPack` maps every `@hashintel/ds-components` icon name to an icon from this set. Pass it to that package's `IconProvider` to swap the design-system icons for these.

## Outline and filled variants

Use `variant="outline"` (the default) or `variant="filled"` on `HashIcon` or any
named icon component. Filled artwork uses `currentColor`; interior marks such as
keyholes, checkmarks, and dice pips are transparent cutouts, so they work on light,
dark, and colored surfaces. Both styles retain the same hover and state behavior.

Closed symbols have filled bodies, including modeling nodes, shapes, files,
notifications, and status indicators. Open symbols such as arrows, equations,
and text retain their line artwork in both variants. Do not rely on fill alone
to communicate a selected state: pair it with an accessible state or text label.

```tsx
<HashIcon name="bell" variant="filled" aria-label="Notifications" />
```

## Styles

The icons style themselves with Panda CSS. The package ships no stylesheet. Instead, add its build info and preset to the Panda config of the application that renders the icons:

```ts
import { defineConfig } from "@pandacss/dev";

import { dsIconsPandaPreset } from "@hashintel/ds-icons/panda-preset";

export default defineConfig({
  presets: [dsIconsPandaPreset],
  include: [
    "./src/**/*.{ts,tsx}",
    "./node_modules/@hashintel/ds-icons/dist/panda.buildinfo.json",
  ],
});
```

The preset defines the keyframes the icon animations use.

## Static hosts

Use the separate `@hashintel/ds-icons/static` entrypoint when a host does not use
Panda CSS or icon animation. It renders the same canonical geometry, without the
motion classes or styling runtime. `size` defaults to `1em`; `variant` and `weight`
work as on `HashIcon`. Use the main entrypoint for animated or stateful icons.

```tsx
import { StaticHashIcon } from "@hashintel/ds-icons/static";

<StaticHashIcon name="copy" aria-label="Copy" />;
```

`HashIconArtwork` draws inside an existing 24 × 24 SVG, including MUI adapters.
The React components declare a client boundary for server-rendered hosts.
Import `getHashIconArtwork(name, variant, idPrefix)` from
`@hashintel/ds-icons/artwork` for trusted, generated SVG markup
for static assets and canvas renderers. Supply an instance-specific prefix when
embedding more than one drawing in an SVG document. The build regenerates this
artwork from `HashIcon`; edit the canonical geometry, not `src/static/artwork.json`.

## One-time and continuous animations

Prefer one-time animations for hover feedback and completed actions. They acknowledge
an interaction without competing with the rest of the interface. The default hover
behavior plays once or settles into a hover pose; Person Running completes one gait
cycle instead of running indefinitely.

Use `animationMode="once"` (the default) or `animationMode="continuous"` to choose
whether an effect repeats. Reserve continuous motion for an ongoing process, such
as loading or playback, and stop it when that process ends. `HashIconProvider`
can set the mode for a subtree; individual icons can override it.

```tsx
// Either mode can run on hover or keyboard focus of the enclosing control.
<button type="button">
  <HashIcon name="personRunning" hoverEffect="bounce" animationMode="once" />
  Run simulation
</button>;

<button type="button">
  <HashIcon
    name="personRunning"
    hoverEffect="bounce"
    animationMode="continuous"
  />
  Preview running
</button>;

// An explicit effect can also follow application state.
<HashIcon
  name="loading"
  effect="rotate"
  animationMode="continuous"
  active={isLoading}
/>;
```

`hoverEffect` accepts `action`, `bounce`, `pulse`, `rotate`, or `draw` (check
`getHashIconEffects(name)` for supported effects). It replaces the default hover
hint and plays only while the enclosing control is hovered or keyboard-focused.
Leaving both states cancels the effect; re-entering plays it again. With no
`hoverEffect`, `animationMode` also controls repetition of the icon's authored
hover keyframes. Static hover poses and application-state transitions do not loop.

The `action` effect follows the symbol: Dash styles flex, shimmer, wave their
dots, or wiggle; file symbols move inside a steady document; Scan Line sweeps;
and Signal modulates its bars. When adding an action, animate the detail that
conveys the operation, keep the icon recognizable, and return to its resting
shape so one-time playback ends cleanly and continuous playback joins smoothly.

Use `effect` with a changing `trigger` for a one-time response to an application
event. Use `active={false}` to stop an explicit effect. For compatibility,
`active={true}` without an explicit or inherited mode still repeats; prefer naming
the mode in new code. `LoadingIcon` explicitly defaults to continuous rotation.

Both modes respect `prefers-reduced-motion` and `motion="none"`. Hover effects
also honor `hover="none"` and disabled controls. Keep essential status information
in text or accessible labels;
never communicate it through animation alone.

## Catalog metadata

`hashIconCatalog` lists each canonical icon with a label, category, description,
related-icon names, motion hint, and optional study name.

```ts
import { hashIconCatalog } from "@hashintel/ds-icons";

const place = hashIconCatalog.find(({ name }) => name === "place");
// place.description explains what the place symbol represents.
// place.related includes "addPlace" and "transition".
```

Each `description` is one sentence explaining the icon's shape and meaning.
Animation controls and motion hints are separate. This descriptive text does not
replace an accessible label for the action a control performs.

`related` contains curated canonical names in catalog order. Relationships are
reciprocal and contain no aliases, duplicates, or self-links. An empty array means
no relationship has been curated; icons are not related solely because they share
a category.

`motion` is the existing motion hint, not a prose description. `hashIconStudies`
still groups design alternatives and describes the group as a whole; its `motion`
text should not be used as an individual icon's description.

## Icon-specific documentation

### Workflow status

Use the named status icons for workflow stages. Set `color` on the icon or let
it inherit the text color. Give a standalone icon an accessible label.

```tsx
<StatusReadyForReviewIcon aria-label="Ready for review" />
<HashIcon name="statusProgress45" aria-label="45% complete" />
<StaticHashIcon name="circleCheck" variant="filled" aria-label="Done" />
```

The progress names run from `statusProgress0` to `statusProgress100` in steps
of five. The inner sector starts at twelve o’clock and fills clockwise. Both
styles keep the gap between the sector and the ring. At 100% the sector fills
the center. Use the filled ellipsis for Building when the amount of work
remaining is unknown. Use the check mark for Done and the cross for both
Canceled and Can’t reproduce.

| Component                    | Artwork for `HashIcon` and `StaticHashIcon` |
| ---------------------------- | ------------------------------------------- |
| `StatusBacklogIcon`          | `statusBacklog` (dashed ring)               |
| `StatusTodoIcon`             | `statusProgress0` (thin ring)               |
| `StatusNextUpIcon`           | `statusNextUp` (thick ring)                 |
| `StatusInProgressIcon`       | `statusProgress15`                          |
| `StatusPausedIcon`           | `statusProgress35`                          |
| `StatusChangesRequestedIcon` | `statusProgress50`                          |
| `StatusReadyForReviewIcon`   | `statusProgress65`                          |
| `StatusReadyToMergeIcon`     | `statusProgress85`                          |
| `StatusBuildingIcon`         | `circleEllipsis` with `variant="filled"`    |
| `StatusDoneIcon`             | `circleCheck` with `variant="filled"`       |
| `StatusCanceledIcon`         | `circleClose` with `variant="filled"`       |
| `StatusDuplicateIcon`        | `statusDuplicate` with `variant="filled"`   |
| `StatusTriageIcon`           | `statusTriage` with `variant="filled"`      |

### Priority

Low, medium and high priority show one, two and three bars at full opacity.
The remaining bars use 40% opacity. The urgent icon defaults to a filled
square with a transparent exclamation mark. Give each standalone icon an
accessible label.

| Priority    | Component            | Artwork for `HashIcon` and `StaticHashIcon` |
| ----------- | -------------------- | ------------------------------------------- |
| No priority | `PriorityNoneIcon`   | `priorityNone` (three dashes)               |
| Urgent      | `PriorityUrgentIcon` | `priorityUrgent` with `variant="filled"`    |
| High        | `PriorityHighIcon`   | `priorityHigh`                              |
| Medium      | `PriorityMediumIcon` | `priorityMedium`                            |
| Low         | `PriorityLowIcon`    | `priorityLow`                               |

### Sort-by icons

The Editing category includes these paired sort indicators. Each pair reverses
the arrow direction; pairs with two symbols or varying line lengths also reverse
their order. Use an accessible label that names the actual order; arrow direction
alone is ambiguous.

| Family              | Down variant                                      | Up variant                                     |
| ------------------- | ------------------------------------------------- | ---------------------------------------------- |
| General             | `sortDown`: three shortening lines                | `sortUp`: three lengthening lines              |
| Alphabetical        | `sortDownAlphabetical`: A above Z                 | `sortUpAlphabetical`: Z above A                |
| Boolean             | `sortDownBoolean`: cross above tick (false first) | `sortUpBoolean`: tick above cross (true first) |
| Date                | `sortDownDate`: oldest first                      | `sortUpDate`: newest first                     |
| Duration            | `sortDownDuration`: shortest first                | `sortUpDuration`: longest first                |
| Priority            | `sortDownPriority`: high priority first           | `sortUpPriority`: low priority first           |
| Empty values        | `sortDownEmptyValues`: missing first              | `sortUpEmptyValues`: populated first           |
| Numeric             | `sortDownNumeric`: 1 above 9                      | `sortUpNumeric`: 9 above 1                     |
| Shape / object type | `sortDownShapes`: circle above triangle           | `sortUpShapes`: triangle above circle          |
| Size                | `sortDownSize`: four lines, largest first         | `sortUpSize`: four lines, smallest first       |

The upper symbol is larger than the lower one to emphasize the starting value.
For booleans, use labels such as “False first” and “True first” rather than
relying on the arrow to communicate the order.

Every name also has a named component, such as `SortDownShapesIcon` or
`SortUpSizeIcon`, and an entry in `hashIconPack`. The existing general,
alphabetical, and numeric exports remain available. Related-icon metadata links
each opposite and alternative sort family. Sort icons use the same one-time
hover feedback as the rest of the set; continuous effects remain opt-in.

### Logic operators and verification

The Logic category includes the following operators and verification concepts.
All use the shared weight scale and keep their strokes open in both styles.
Filled dots mark states or events where that distinction carries meaning.

| Name                  | Meaning                                            |
| --------------------- | -------------------------------------------------- |
| `logicAnd`            | All conditions hold.                               |
| `logicOr`             | At least one condition holds.                      |
| `logicNot`            | Negates a condition.                               |
| `logicImplies`        | One condition implies another.                     |
| `logicEquivalent`     | Two conditions are logically equivalent.           |
| `logicForAll`         | A condition holds for every member.                |
| `logicExists`         | Some member satisfies a condition.                 |
| `logicNext`           | Highlights the next state in a sequence.           |
| `logicUntil`          | A condition persists until an event occurs.        |
| `logicBranching`      | A state has alternative possible futures.          |
| `logicInvariant`      | The same condition holds across states.            |
| `logicCounterexample` | A trace reaches a state that violates a property.  |
| `logicConstraint`     | An inequality restricts the permitted values.      |
| `logicRobustness`     | Shows the margin between a signal and a threshold. |

### Temporal logic

The Logic category includes three Signal Temporal Logic representations and
three Linear Temporal Logic representations:

| Name                     | Representation                                 |
| ------------------------ | ---------------------------------------------- |
| `logicSignalBounded`     | A waveform with a marked time interval         |
| `logicSignalThreshold`   | A waveform crossing a predicate threshold      |
| `logicSignalClock`       | A waveform beside a clock                      |
| `logicStateSequence`     | Successive states on one execution path        |
| `logicTemporalOperators` | Always and eventually symbols above a timeline |
| `logicBooleanTrace`      | True and false values stepping through time    |

Each name also has a component such as `LogicSignalBoundedIcon` and an entry in
`hashIconPack`. These are visual representations, so use an accessible label
that identifies the logic or operation in context.

## Brand artwork

Brand artwork is maintained separately in the private `@hashintel/salt-brands` package. This package contains symbol icons and does not include a brand catalogue or brand assets.
