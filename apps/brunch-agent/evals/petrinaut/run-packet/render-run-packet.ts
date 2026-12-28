import { seconds, table } from "../../../src/server/telemetry-readback.ts";
import { toolCategories } from "./tool-categories.ts";

import type {
  Distribution,
  PacketExchange,
  RunPacket,
} from "./build-run-packet.ts";

const share = (part: number | null, whole: number): string =>
  part === null || whole === 0 ? "–" : `${Math.round((100 * part) / whole)}%`;

const distribution = ({ median, p90, max }: Distribution): string =>
  `median ${seconds(median)}, p90 ${seconds(p90)}, max ${seconds(max)}`;

const toolMix = (exchange: PacketExchange): string =>
  toolCategories
    .flatMap((category) =>
      exchange.categories[category].calls === 0
        ? []
        : [`${category} ${exchange.categories[category].calls}`],
    )
    .join(", ");

const counted = (counts: Readonly<Record<string, number>>): string =>
  Object.entries(counts)
    .map(([name, count]) => `${name} ×${count}`)
    .join(", ");

const modelRequestsLine = ({ modelRequests }: RunPacket["summary"]): string =>
  modelRequests === null
    ? "- Model requests: unknown without a server-log chronology"
    : `- Model requests: ${modelRequests.total} (${counted(modelRequests.byModel) || "none"}); ${modelRequests.retries} retries, ${modelRequests.failed} failed${
        modelRequests.failed === 0 ? "" : ` (${counted(modelRequests.errors)})`
      }`;

const netCell = (exchange: PacketExchange): string =>
  exchange.netAfter === null
    ? "–"
    : `${exchange.netAfter.places}/${exchange.netAfter.transitions}/${exchange.netAfter.arcs}`;

const netChangesLine = ({ netChangeTotals }: RunPacket["summary"]): string => {
  if (netChangeTotals === null)
    return "- Net changes accounted for: unknown without a snapshot";
  const totals = netChangeTotals;
  const named = totals.namedByOwnId + totals.namedThroughParent;
  const signals = `${totals.turnEndSignals} signal${totals.turnEndSignals === 1 ? "" : "s"}`;
  return `- Net changes accounted for: ${named} of ${totals.elementsChanged} elements named in their exchange (${share(named, totals.elementsChanged)}: ${totals.namedByOwnId} by own id, ${totals.namedThroughParent} through a parent), ${totals.namedLater} named later; ${totals.listedInReceipt} listed in a receipt, ${totals.listedAtTurnEnd} at turn end (${signals}); ${
    totals.neither === 0
      ? "none neither named nor listed"
      : `**${totals.neither} neither named nor listed**`
  }`;
};

const netChangesTable = (packet: RunPacket): string[] => {
  const rows = packet.exchanges.flatMap((exchange) => {
    const account = exchange.netChangeAccount;
    if (
      account === null ||
      (account.elementsChanged === 0 && exchange.netChanges === 0)
    )
      return [];
    return [
      [
        String(exchange.index),
        String(exchange.netChanges),
        String(account.elementsChanged),
        String(account.withoutRevision),
        String(account.namedByOwnId),
        String(account.namedThroughParent),
        String(account.namedLater),
        String(account.listedInReceipt),
        account.turnEndSignals === 0 ? "–" : String(account.listedAtTurnEnd),
        String(account.turnEndSignals),
        account.neither === 0 ? "0" : `**${account.neither}**`,
      ],
    ];
  });
  if (rows.length === 0) return [];
  return [
    "",
    "## Net changes by exchange",
    "",
    "Calls counts tool calls that moved the document revision. Signals counts end-of-turn signals recorded in older runs. The remaining measures count distinct elements. Named by own id and Named via parent mean by a reflection of the same exchange, Named later by a reflection of a later one. In a receipt and At turn end count elements a commit receipt or a signal listed whose changes the same exchange did not name; At turn end is `–` when no signal was recorded. Neither counts elements with at least one change that no reflection names and no following receipt or signal lists. An element changed more than once can appear in both a listed column and Neither.",
    "",
    table(
      [
        "#",
        "Calls",
        "Elements",
        "No revision",
        "Named by own id",
        "Named via parent",
        "Named later",
        "In a receipt",
        "At turn end",
        "Signals",
        "Neither",
      ],
      rows,
    ),
  ];
};

/** The packet as Markdown for reading beside the run's transcript. */
export const renderRunPacket = (packet: RunPacket): string => {
  const { metadata, summary } = packet;
  const lines: string[] = [`# Run packet: ${packet.label}`, ""];
  if (metadata) {
    lines.push(
      `- Case: ${metadata.caseName ?? "–"}`,
      `- Brunch: ${metadata.brunchModel ?? "default"} (${metadata.brunchThinking ?? "default"})`,
      `- Persona: ${metadata.personaDriver ?? "–"}`,
      `- Guidance: ${metadata.guidanceSha256?.slice(0, 12) ?? "–"}`,
      `- Created: ${metadata.createdAt ?? "–"}`,
    );
  }
  if (!packet.sources.chronology) {
    lines.push(
      "- No server-log chronology: argument-streaming times are unknown, and time before output includes argument streaming for steps without text.",
    );
  }
  const { skipped } = packet.sources;
  const { incomplete } = summary;
  const gaps = [
    [
      incomplete.unsettledExchanges,
      "never settled, left out of the time sums",
      "exchange",
    ],
    [
      packet.sources.chronology
        ? summary.exchanges - summary.exchangesWithChronology
        : 0,
      "without a chronology line, left out of the argument-streaming and model-request totals",
      "exchange",
    ],
    [incomplete.cutOffMessages, "cut off before its message completed", "step"],
    [
      incomplete.cutOffToolPhases,
      "cut off before its tool results were committed",
      "step",
    ],
    [skipped.batches, "unreadable, skipped", "stream batch"],
    [skipped.events, "malformed, skipped", "stream event"],
    [skipped.chronologyLines, "unreadable, skipped", "chronology line"],
  ] as const;
  const found = gaps.flatMap(([count, what, noun]) =>
    count === 0 ? [] : [`${count} ${noun}${count === 1 ? "" : "s"} ${what}`],
  );
  if (found.length > 0) {
    lines.push(`- Incomplete run: ${found.join("; ")}.`);
  }
  lines.push(
    "",
    "## Summary",
    "",
    `${summary.exchanges} exchanges, ${seconds(summary.activeMs)} of Brunch time (${seconds(summary.wallMs)} wall, less ${seconds(summary.approvalWaitMs)} waiting on approvals); ${summary.steps} model steps (${summary.stepsPerExchange?.toFixed(1) ?? "–"} per exchange: ${summary.stepsByToolCount.none} without tools, ${summary.stepsByToolCount.one} with one, ${summary.stepsByToolCount.several} with several).`,
    "",
    `- Per exchange: ${distribution(summary.activePerExchangeMs)}`,
    `- Until first reply text (approval waits included): ${distribution(summary.untilFirstTextMs)}`,
    "",
    table(
      ["Where the time goes", "Time", "Share of Brunch time"],
      [
        [
          "Model steps",
          seconds(summary.modelMs),
          share(summary.modelMs, summary.activeMs),
        ],
        [
          "… before first output",
          seconds(summary.beforeOutputMs),
          share(summary.beforeOutputMs, summary.activeMs),
        ],
        [
          "… … in reasoning blocks",
          seconds(summary.reasoningBeforeOutputMs),
          share(summary.reasoningBeforeOutputMs, summary.activeMs),
        ],
        [
          `… … rest of the wait (first event, burst tool arguments: ${summary.burstArgumentChars === null ? "unknown" : `${summary.burstArgumentChars} chars`})`,
          seconds(summary.restBeforeOutputMs),
          share(summary.restBeforeOutputMs, summary.activeMs),
        ],
        [
          "… tool-argument streaming",
          seconds(summary.argumentStreamingMs),
          share(summary.argumentStreamingMs, summary.activeMs),
        ],
        [
          "… reply text",
          seconds(summary.textMs),
          share(summary.textMs, summary.activeMs),
        ],
        [
          "Tool phases (execution, browser round trips)",
          seconds(summary.toolPhaseMs - summary.approvalWaitMs),
          share(summary.toolPhaseMs - summary.approvalWaitMs, summary.activeMs),
        ],
      ],
    ),
    "",
    table(
      [
        "Tool category",
        "Calls",
        "Execution (summed per call)",
        "Argument chars",
      ],
      toolCategories
        .filter((category) => summary.categories[category].calls > 0)
        .map((category) => [
          category,
          String(summary.categories[category].calls),
          seconds(summary.categories[category].executionMs),
          String(summary.categories[category].argumentChars),
        ]),
    ),
    "",
    modelRequestsLine(summary),
    `- Skill activations: ${counted(summary.skillActivations) || "none"}; resource reads: ${summary.skillResourceReads}`,
    `- Skill reloads: ${summary.skillReloads} (${summary.skillReloadsAfterCompaction} after a compaction); compactions: ${summary.compactions}`,
    netChangesLine(summary),
    `- Ledger: ${summary.ledgerCommits} commits (${summary.ledgerRefused} refused), ${summary.ledgerArgumentChars} argument chars, ${summary.ledgerDroppedAddressKinds} address kinds dropped`,
    `- Commit checks: ${summary.commitChecks} of ${summary.exchanges} exchanges`,
    `- Tool calls of ${seconds(30_000)} or more (likely approval waits): ${summary.longToolCalls}`,
    `- Tokens: ${summary.usage.inputTokens} input, ${summary.usage.cacheReadTokens} cache read, ${summary.usage.cacheWriteTokens} cache write, ${summary.usage.outputTokens} output (${summary.usage.reasoningTokens} reasoning); USD ${summary.usage.costUsd.toFixed(2)}`,
  );
  if (packet.finalLedger) {
    const ledger = packet.finalLedger;
    lines.push(
      `- Final Ledger: ${ledger.acceptedCommits} accepted commits, ${ledger.entities} entities, ${ledger.claims} claims, ${ledger.obligations} obligations`,
    );
  }
  if (packet.finalNet) {
    const net = packet.finalNet;
    lines.push(
      `- Final net: ${net.places} places, ${net.transitions} transitions, ${net.arcs} arcs; ${net.tokenTypes} token types, ${net.colouredPlaces} coloured places; ${net.parameters} parameters, ${net.differentialEquations} equations, ${net.metrics} metrics, ${net.scenarios} scenarios`,
    );
  }
  lines.push(
    "",
    "## Exchanges",
    "",
    table(
      [
        "#",
        "Active",
        "First text",
        "Steps",
        "Retries",
        "Before output (reasoning + rest)",
        "Args",
        "Tools",
        "Commit chars",
        "Net P/T/A",
        "Tool mix",
        "Skills",
      ],
      packet.exchanges.map((exchange) => [
        exchange.outcome === "completed"
          ? String(exchange.index)
          : `${exchange.index} (${exchange.outcome ?? (exchange.wallMs === null ? "unsettled" : "no outcome")})`,
        seconds(exchange.activeMs),
        seconds(exchange.untilFirstTextMs),
        String(exchange.steps.length),
        exchange.modelRequests === null
          ? "–"
          : String(
              exchange.modelRequests.filter(
                (request) => request.retryOf !== null,
              ).length,
            ),
        `${seconds(exchange.beforeOutputMs)} (${seconds(exchange.reasoningBeforeOutputMs)} + ${seconds(exchange.restBeforeOutputMs)})`,
        seconds(exchange.argumentStreamingMs),
        seconds(exchange.toolPhaseMs),
        String(exchange.ledger.argumentChars),
        netCell(exchange),
        toolMix(exchange),
        [
          ...exchange.compactions.map(() => "⟲ compaction"),
          ...exchange.skillActivations,
        ].join(", "),
      ]),
    ),
    ...netChangesTable(packet),
    "",
    "## Step shapes",
    "",
    ...packet.exchanges.map(
      (exchange) =>
        `${exchange.index}. ${(exchange.commitCheck === null
          ? exchange.stepShape
          : exchange.stepShape.toSpliced(
              exchange.stepShape.length - exchange.commitCheck.stepsAfter,
              0,
              "commit check",
            )
        ).join(" → ")}`,
    ),
    "",
    "## Scoring",
    "",
    `Against the case's \`key.md\`: not scored.`,
    "",
  );
  return lines.join("\n");
};
