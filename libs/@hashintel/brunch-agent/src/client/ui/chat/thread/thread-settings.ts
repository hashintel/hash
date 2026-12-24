import { createContext, type ComponentType, type RefObject } from "react";

import type {
  ThreadPrimitive,
  ToolCallMessagePartComponent,
} from "@assistant-ui/react";

/** Where in a message the thread places a host-drawn piece, in the order it draws them. */
export type ThreadPiecePlace =
  /** The whole note; a host without a note of its own draws `ThreadSystemNote`. */
  | "system-note"
  /** Under the user's bubble. */
  | "after-user-text"
  /** Before an assistant message's parts. */
  | "before-answer"
  /** After the message's parts, before how the turn ended. */
  | "after-answer";

/**
 * What the thread hands a host-drawn piece: primitive values only, so a
 * memoised piece of a finished message never sees a new prop.
 */
export type ThreadPieceProps = {
  readonly messageId: string;
  readonly place: ThreadPiecePlace;
  /** The message is still being written: running, or waiting on a decision. */
  readonly active: boolean;
  /** The message ended by a Stop. */
  readonly stopped: boolean;
};

export type ThreadProps = Omit<
  ThreadPrimitive.Root.Props,
  "asChild" | "children" | "onScroll"
> & {
  /**
   * Draws what the thread places but doesn't draw itself. Must be a stable
   * component: the thread draws nothing in those places without it.
   */
  readonly HostPiece?: ComponentType<ThreadPieceProps>;
  /**
   * Draws a tool call that has no UI of its own in the runtime's toolkit, as
   * assistant-ui's tool fallback does. Without it such a call draws nothing.
   */
  readonly ToolFallback?: ToolCallMessagePartComponent;
  /** "Copy answer" failed. */
  readonly onCopyError?: (error: unknown) => void;
  /**
   * Names a running tool call, for the header of the work fold it runs in.
   * Undefined falls back to `workingLabel`.
   */
  readonly toolStatusLabel?: (toolName: string) => string | undefined;
  /** What the thread says while it works and names nothing more specific. Defaults to "Working…". */
  readonly workingLabel?: string;
  /**
   * Goes up each time this page's person sends, from the composer or from
   * anywhere else; the thread takes the reader to the end when it changes.
   */
  readonly sendCount?: number;
};

/** The thread's callbacks, read only when the person acts. */
export type ThreadCallbacks = Pick<ThreadProps, "onCopyError">;

/**
 * Names a running tool call for its work fold's header. A context of its own,
 * so a new one renders only those headers.
 */
export const ToolStatusLabelContext =
  createContext<ThreadProps["toolStatusLabel"]>(undefined);

export type ThreadSettings = {
  readonly HostPiece: ThreadProps["HostPiece"];
  readonly ToolFallback: ThreadProps["ToolFallback"];
  readonly callbacks: RefObject<ThreadCallbacks>;
} & Required<Pick<ThreadProps, "workingLabel">>;

export const ThreadSettingsContext = createContext<ThreadSettings>({
  HostPiece: undefined,
  ToolFallback: undefined,
  workingLabel: "Working…",
  callbacks: { current: {} },
});
