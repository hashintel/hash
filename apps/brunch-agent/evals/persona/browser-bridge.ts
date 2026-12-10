/** Run-local JSONL socket. The launcher alone owns Chrome; agents send records. */
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createConnection, createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import * as v from "valibot";

import {
  createJsonlLineReader,
  encodePersonaRecord,
  parsePersonaCommand,
  personaRecordSchema,
  type PersonaCommand,
  type PersonaEvent,
  type PersonaQuestion,
  type PersonaRecord,
  type PersonaResponse,
  type PersonaTranscriptEntry,
} from "./rpc-protocol.ts";

import type { PersonaIntent } from "./shared/docked-answers.ts";

export type PersonaBrowserReply = {
  readonly text: string;
  readonly submissionIds: readonly string[];
  /** The questions the reply docked on the composer. */
  readonly questions?: readonly PersonaQuestion[];
};

/**
 * What the persona sent: the case's opening, or an intent the launcher
 * resolves against the questions docked when it submits.
 */
export type PersonaUtterance =
  | { readonly kind: "opening"; readonly text: string }
  | PersonaIntent;

/** What the launcher tells the persona once Brunch has the utterance. */
export type PersonaAdmission = {
  /** The text Brunch received, when it isn't the utterance as given. */
  readonly sent?: string;
  /** Labels of the docked questions left unanswered. */
  readonly unanswered?: readonly string[];
  /** `pick` labels that named no option of any docked question. */
  readonly unmatchedPicks?: readonly string[];
};

export type PersonaBridgeHandlers = {
  /**
   * The case's opening, which `open` sends as the persona's first message;
   * undefined when the conversation already exists, as on resume.
   */
  opening: string | undefined;
  /** Submit through the real composer; call `admitted` once Brunch accepts it. */
  prompt(
    utterance: PersonaUtterance,
    turn: {
      readonly signal: AbortSignal;
      readonly admitted: (admission?: PersonaAdmission) => void;
      readonly opening: boolean;
    },
  ): Promise<PersonaBrowserReply>;
  getState(): Record<string, unknown>;
  getTranscript(): Promise<readonly PersonaTranscriptEntry[]>;
  end(reason: string | undefined): void;
};

/** The utterance as written, for a launcher that did not say what Brunch received. */
const utteranceText = (utterance: PersonaUtterance): string => {
  switch (utterance.kind) {
    case "opening":
      return utterance.text;
    case "say":
      return utterance.message ?? utterance.pick?.join(", ") ?? "";
    case "answer":
      return utterance.answers.join("\n");
  }
};

/** Browser-turn errors wrap the stop that caused them; read through `cause`. */
const isAbort = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === "AbortError" || isAbort(error.cause));

export const openPersonaBrowserBridge = async (
  handlers: PersonaBridgeHandlers,
) => {
  // macOS socket paths are short; never put this under the deep workspace path.
  const directory = await mkdtemp(join(tmpdir(), "bp-"));
  const socketPath = join(directory, "s");
  const removeDirectory = () => rm(directory, { recursive: true });
  const sockets = new Set<Socket>();
  const tasks = new Set<Promise<void>>();
  let active: AbortController | undefined;
  let completedTurns = 0;
  // Set once the opening is admitted: an admitted message is never resent.
  let opened = handlers.opening === undefined;

  const send = (socket: Socket, record: PersonaRecord) => {
    if (!socket.destroyed) socket.write(encodePersonaRecord(record));
  };
  const broadcast = (event: PersonaEvent) => {
    for (const socket of sockets) send(socket, event);
  };
  const succeed = (
    command: PersonaCommand,
    data?: unknown,
  ): PersonaResponse => ({
    ...(command.id === undefined ? {} : { id: command.id }),
    type: "response",
    command: command.type,
    success: true,
    ...(data === undefined ? {} : { data }),
  });
  const fail = (command: PersonaCommand, error: unknown): PersonaResponse => ({
    ...(command.id === undefined ? {} : { id: command.id }),
    type: "response",
    command: command.type,
    success: false,
    error: error instanceof Error ? error.message : String(error),
  });

  const prompt = async (
    socket: Socket,
    command: Extract<PersonaCommand, { type: "open" | "prompt" | "answer" }>,
  ) => {
    if (active) {
      send(socket, fail(command, "A persona turn is already active"));
      return;
    }
    const opening = command.type === "open";
    // `open` only before the conversation exists, the others only after.
    const utterance: PersonaUtterance | undefined = opening
      ? opened || handlers.opening === undefined
        ? undefined
        : { kind: "opening", text: handlers.opening }
      : opened
        ? command.type === "answer"
          ? { kind: "answer", answers: command.answers }
          : {
              kind: "say",
              ...(command.message === undefined
                ? {}
                : { message: command.message }),
              ...(command.pick === undefined ? {} : { pick: command.pick }),
            }
        : undefined;
    if (utterance === undefined) {
      send(
        socket,
        fail(
          command,
          opening
            ? "The conversation is already open; reply with `say`."
            : "Start the conversation with `open`, which sends your opening message.",
        ),
      );
      return;
    }
    const controller = new AbortController();
    active = controller;
    const abortOnClose = () => controller.abort();
    socket.once("close", abortOnClose);
    const turn = { admitted: false };
    try {
      const reply = await handlers.prompt(utterance, {
        signal: controller.signal,
        opening,
        admitted: (admission = {}) => {
          if (turn.admitted) return;
          turn.admitted = true;
          opened = true;
          send(socket, succeed(command));
          const { sent, unanswered, unmatchedPicks } = admission;
          broadcast({
            type: "turn_start",
            message: sent ?? utteranceText(utterance),
            ...(unanswered?.length ? { unanswered: [...unanswered] } : {}),
            ...(unmatchedPicks?.length
              ? { unmatchedPicks: [...unmatchedPicks] }
              : {}),
          });
        },
      });
      // The sender waits for the admission response before reading events.
      if (!turn.admitted)
        throw new Error("The persona turn replied without being admitted");
      completedTurns += 1;
      broadcast({
        type: "assistant_message",
        text: reply.text,
        ...(reply.questions?.length ? { questions: [...reply.questions] } : {}),
      });
      broadcast({
        type: "turn_settled",
        outcome: "replied",
        submissionIds: [...reply.submissionIds],
      });
    } catch (error) {
      if (!turn.admitted) send(socket, fail(command, error));
      else
        broadcast({
          type: "turn_settled",
          outcome:
            controller.signal.aborted || isAbort(error) ? "aborted" : "failed",
          submissionIds: [],
          error: error instanceof Error ? error.message : String(error),
        });
    } finally {
      socket.off("close", abortOnClose);
      active = undefined;
    }
  };

  const dispatch = async (socket: Socket, command: PersonaCommand) => {
    switch (command.type) {
      case "open":
      case "prompt":
      case "answer":
        return prompt(socket, command);
      case "get_state":
        return send(
          socket,
          succeed(command, {
            ...handlers.getState(),
            turnActive: active !== undefined,
            completedTurns,
          }),
        );
      case "get_transcript":
        return send(
          socket,
          await handlers
            .getTranscript()
            .then((entries) => succeed(command, { entries }))
            .catch((error: unknown) => fail(command, error)),
        );
      case "end":
        socket.write(encodePersonaRecord(succeed(command)), () =>
          handlers.end(command.reason),
        );
        return;
      default: {
        const unhandled: never = command;
        throw new Error(
          `Unhandled persona command ${JSON.stringify(unhandled)}`,
        );
      }
    }
  };

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    const reader = createJsonlLineReader((line) => {
      const parsed = parsePersonaCommand(line);
      if (!parsed.ok) {
        send(socket, parsed.response);
        return;
      }
      const task = dispatch(socket, parsed.command).catch((error: unknown) =>
        send(socket, fail(parsed.command, error)),
      );
      tasks.add(task);
      void task.finally(() => tasks.delete(task));
    });
    socket.on("data", (chunk: Buffer) => reader.write(chunk));
    socket.on("end", () => reader.end());
    socket.on("error", () => socket.destroy());
  });
  try {
    server.listen(socketPath);
    await once(server, "listening");
  } catch (error) {
    await removeDirectory();
    throw error;
  }
  return {
    socketPath,
    async close() {
      active?.abort();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((done) => server.close(() => done()));
      await Promise.allSettled(tasks);
      await removeDirectory();
    },
  };
};

/**
 * Send one command and collect its records: the matching response, and for an
 * accepted prompt every event through `turn_settled`.
 */
export const sendPersonaCommand = (
  socketPath: string,
  command: PersonaCommand,
  options: { signal?: AbortSignal } = {},
): Promise<readonly PersonaRecord[]> =>
  new Promise((resolve, reject) => {
    const id = command.id ?? randomUUID();
    const records: PersonaRecord[] = [];
    let accepted = false;
    let settled = false;
    const socket = createConnection(socketPath);
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener("abort", onAbort);
      socket.end();
      if (error === undefined) resolve(records);
      else reject(error);
    };
    const onAbort = () => {
      socket.destroy();
      const reason: unknown = options.signal?.reason;
      finish(reason instanceof Error ? reason : new Error("Aborted"));
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const reader = createJsonlLineReader((line) => {
      let record: PersonaRecord;
      try {
        record = v.parse(personaRecordSchema, JSON.parse(line));
      } catch (error) {
        finish(
          error instanceof Error
            ? error
            : new Error("Unreadable persona bridge record"),
        );
        return;
      }
      if (record.type === "response") {
        if (record.id !== id) return;
        records.push(record);
        if (
          !record.success ||
          (command.type !== "prompt" &&
            command.type !== "open" &&
            command.type !== "answer")
        )
          finish();
        else accepted = true;
        return;
      }
      if (!accepted) return;
      records.push(record);
      if (record.type === "turn_settled") finish();
    });
    socket.on("data", (chunk: Buffer) => reader.write(chunk));
    socket.on("error", (error: Error) =>
      finish(
        // The launcher removes the socket when the run stops, for example
        // at its message limit; say so rather than leave a bare ENOENT.
        "code" in error &&
          (error.code === "ENOENT" || error.code === "ECONNREFUSED")
          ? new Error(
              "This run has ended: its launcher has stopped, for example at its message limit or by the operator. Send nothing more; report to the operator.",
              { cause: error },
            )
          : error,
      ),
    );
    socket.on("close", () =>
      finish(new Error("Persona bridge closed the connection")),
    );
    socket.write(encodePersonaRecord({ ...command, id }));
  });
