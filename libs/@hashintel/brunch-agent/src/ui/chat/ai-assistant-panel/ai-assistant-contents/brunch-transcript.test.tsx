// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, expect, test } from "vitest";

import { TestEditorApi } from "../../testing/create-test-editor-api";
import { BrunchTranscript } from "./brunch-transcript";
import { preloadMarkdown } from "./shared/markdown";

import type { PetrinautAiMessage } from "../types";
import type { ComponentProps } from "react";

// Replies draw at once once the Markdown renderer has loaded.
beforeAll(() => preloadMarkdown(undefined));
afterEach(cleanup);

const transcriptProps = {
  handlersRef: { current: { onRetryMessage: () => {} } },
  interactiveTools: [],
  stopped: false,
  noReply: false,
  canRetry: false,
  voice: false,
} satisfies Omit<ComponentProps<typeof BrunchTranscript>, "messages" | "busy">;

const conversation = (
  replyState: "streaming" | "done",
): PetrinautAiMessage[] => [
  {
    id: "question",
    role: "user",
    parts: [{ type: "text", text: "What matters most?" }],
  },
  {
    id: "reply",
    role: "assistant",
    parts: [{ type: "text", text: "**bold", state: replyState }],
  },
];

const reply = (container: HTMLElement) =>
  container.querySelector('[data-answer="brunch"]');

test("a reply repairs unfinished Markdown while it streams and shows its literal text once settled", () => {
  const { container, rerender } = render(
    <TestEditorApi>
      <BrunchTranscript
        {...transcriptProps}
        busy
        messages={conversation("streaming")}
      />
    </TestEditorApi>,
  );

  expect(reply(container)?.querySelector("strong")?.textContent).toBe("bold");
  expect(reply(container)?.textContent).toBe("bold");

  rerender(
    <TestEditorApi>
      <BrunchTranscript
        {...transcriptProps}
        busy={false}
        messages={conversation("done")}
      />
    </TestEditorApi>,
  );

  expect(reply(container)?.querySelector("strong")).toBeNull();
  expect(reply(container)?.textContent).toBe("**bold");
});
