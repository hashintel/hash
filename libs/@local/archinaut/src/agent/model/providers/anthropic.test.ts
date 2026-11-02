import { describe, expect, it } from "vitest";

import { createAnthropicProvider } from "./anthropic";

import type { AgentMessage, TurnRequest } from "../provider";

/** A Messages API streamed reply, as server-sent events. */
const sse = (events: object[]): Response =>
  new Response(
    events
      .map(
        (event) =>
          `event: ${(event as { type: string }).type}\ndata: ${JSON.stringify(event)}\n\n`,
      )
      .join(""),
    {
      headers: { "content-type": "text/event-stream" },
    },
  );

const reply = (
  blocks: object[],
  deltas: object[],
  stopReason: string,
): object[] => [
  {
    type: "message_start",
    message: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: {
        input_tokens: 120,
        output_tokens: 1,
        cache_read_input_tokens: 100,
        cache_creation_input_tokens: 0,
      },
    },
  },
  ...blocks.flatMap((block, index) => [
    { type: "content_block_start", index, content_block: block },
    ...(deltas[index] === undefined
      ? []
      : [{ type: "content_block_delta", index, delta: deltas[index] }]),
    { type: "content_block_stop", index },
  ]),
  {
    type: "message_delta",
    delta: { stop_reason: stopReason, stop_sequence: null },
    usage: { output_tokens: 30 },
  },
  { type: "message_stop" },
];

const request = (
  messages: AgentMessage[],
  onText?: (delta: string) => void,
): TurnRequest => ({
  system: { rules: "Cite.", reference: "# Architecture" },
  messages,
  tools: [
    {
      name: "search_docs",
      description: "Search.",
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" } },
      },
    },
  ],
  ...(onText === undefined ? {} : { onText }),
});

describe("the Claude provider", () => {
  it("sends the cached reference, the tools and the effort, and reads a streamed tool call", async () => {
    const bodies: Record<string, unknown>[] = [];
    const provider = createAnthropicProvider({
      model: "claude-opus-5-5",
      apiKey: "test-key",
      effort: "medium",
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return sse(
          reply(
            [
              { type: "thinking", thinking: "", signature: "" },
              { type: "text", text: "" },
              {
                type: "tool_use",
                id: "toolu_1",
                name: "search_docs",
                input: {},
              },
            ],
            [
              { type: "signature_delta", signature: "sig" },
              { type: "text_delta", text: "Searching." },
              { type: "input_json_delta", partial_json: '{"query":"handle"}' },
            ],
            "tool_use",
          ),
        );
      },
    });
    const streamed: string[] = [];
    const result = await provider.turn(
      request(
        [
          {
            role: "user",
            parts: [{ type: "text", text: "Who implements the handle?" }],
          },
        ],
        (delta) => streamed.push(delta),
      ),
    );

    const body = bodies[0] ?? {};
    expect(body).toMatchObject({
      model: "claude-opus-5-5",
      output_config: { effort: "medium" },
      stream: true,
      system: [
        { text: "Cite." },
        { text: "# Architecture", cache_control: { type: "ephemeral" } },
      ],
      tools: [{ name: "search_docs", input_schema: { type: "object" } }],
      messages: [
        {
          role: "user",
          content: [{ type: "text", text: "Who implements the handle?" }],
        },
      ],
    });
    expect(body).not.toHaveProperty("thinking");
    expect(streamed).toEqual(["Searching."]);
    expect(result.stopReason).toBe("tool-use");
    expect(result.message.parts).toEqual([
      { type: "text", text: "Searching." },
      {
        type: "tool-call",
        id: "toolu_1",
        name: "search_docs",
        input: { query: "handle" },
      },
    ]);
    expect(result.usage).toEqual({
      inputTokens: 120,
      outputTokens: 30,
      cacheReadTokens: 100,
      cacheWriteTokens: 0,
    });
    expect(result.message.native?.provider).toBe("anthropic");
  });

  it("replays its own reply verbatim, thinking included, and maps another provider's from parts", async () => {
    const bodies: { messages: unknown[] }[] = [];
    const provider = createAnthropicProvider({
      model: "claude-sonnet-5-5",
      apiKey: "test-key",
      effort: "low",
      fetch: async (_url, init) => {
        bodies.push(JSON.parse(String(init?.body)) as { messages: unknown[] });
        return sse(
          reply(
            [{ type: "text", text: "" }],
            [{ type: "text_delta", text: "Done." }],
            "end_turn",
          ),
        );
      },
    });
    const native = [
      { type: "thinking", thinking: "", signature: "sig" },
      {
        type: "tool_use",
        id: "toolu_1",
        name: "search_docs",
        input: { query: "handle" },
      },
    ];
    const result = await provider.turn(
      request([
        { role: "user", parts: [{ type: "text", text: "Q1" }] },
        {
          role: "assistant",
          parts: [
            {
              type: "tool-call",
              id: "toolu_1",
              name: "search_docs",
              input: { query: "handle" },
            },
          ],
          native: { provider: "anthropic", content: native },
        },
        {
          role: "user",
          parts: [
            {
              type: "tool-result",
              id: "toolu_1",
              name: "search_docs",
              output: [{ id: "a" }],
              isError: false,
            },
          ],
        },
        {
          role: "assistant",
          parts: [{ type: "text", text: "From offline." }],
          native: { provider: "offline", content: "x" },
        },
        { role: "user", parts: [{ type: "text", text: "Q2" }] },
      ]),
    );
    expect(bodies[0]?.messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Q1" }] },
      { role: "assistant", content: native },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_1",
            content: '[{"id":"a"}]',
            is_error: false,
          },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "From offline." }] },
      { role: "user", content: [{ type: "text", text: "Q2" }] },
    ]);
    expect(result).toMatchObject({
      stopReason: "end",
      message: { parts: [{ type: "text", text: "Done." }] },
    });
  });

  it("surfaces an API error as a rejection", async () => {
    const provider = createAnthropicProvider({
      model: "claude-opus-5-5",
      apiKey: "bad",
      effort: "medium",
      fetch: async () =>
        new Response(
          JSON.stringify({
            type: "error",
            error: {
              type: "authentication_error",
              message: "invalid x-api-key",
            },
          }),
          {
            status: 401,
            headers: { "content-type": "application/json" },
          },
        ),
    });
    await expect(
      provider.turn(
        request([{ role: "user", parts: [{ type: "text", text: "Q" }] }]),
      ),
    ).rejects.toThrow(/invalid x-api-key/u);
  });
});
