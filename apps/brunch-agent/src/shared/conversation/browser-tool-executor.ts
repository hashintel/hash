import type { JsonValue } from "@flue/runtime";
import type {
  BrowserToolEnvelope,
  ClientToolResult,
  ResolvedElementIds,
} from "@hashintel/brunch-agent";

/** What the bound browser settles a call with, without its correlation. */
type BrowserToolResult = Pick<ClientToolResult, "output" | "metadata">;

/** Issues one call to the bound browser and resolves with its settled result. */
export type BrowserToolExecutor = (call: {
  readonly toolName: string;
  readonly input: unknown;
  readonly toolCallId: string;
  readonly signal?: AbortSignal;
  /** What the model's short element IDs in this call resolved to; the browser applies it to the model's call. */
  readonly resolvedElementIds?: ResolvedElementIds;
}) => Promise<BrowserToolResult>;

/**
 * The browser's output goes to the model; the envelope, its metadata and
 * what the call's short element IDs resolved to stay host-only.
 */
export const browserResultEnvelope = (
  result: BrowserToolResult,
  resolvedElementIds?: ResolvedElementIds,
) =>
  ({
    brunchBrowserResult: true,
    output: result.output,
    ...(result.metadata === undefined ? {} : { metadata: result.metadata }),
    ...(resolvedElementIds === undefined ? {} : { resolvedElementIds }),
  }) satisfies BrowserToolEnvelope & JsonValue;
