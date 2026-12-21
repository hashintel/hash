/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { UserMessageText } from "./user-message-text";

afterEach(cleanup);

const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";

test("text without a recognised reference shows exactly as sent, unknown directives included", () => {
  const text = "Step #3 of :other[x]{name=x} and $Queue, as typed";
  const { container } = render(<UserMessageText>{text}</UserMessageText>);
  expect(container.textContent).toBe(text);
  expect(container.querySelector("[data-reference]")).toBeNull();
});

test("a recognised reference reads as its name; an unknown directive beside it stays text in the formatter's spelling", () => {
  const text = `Is :place[Queue]{name=${queueId}} fed by :other[x]{name=x}?`;
  const { container } = render(<UserMessageText>{text}</UserMessageText>);

  expect(container.textContent).toBe("Is Queue fed by :other[x]?");
  const references = container.querySelectorAll("[data-reference]");
  expect(Array.from(references, (reference) => reference.textContent)).toEqual([
    "Queue",
  ]);
  expect(references[0]?.getAttribute("data-reference")).toBe("place");
  // What the person reads never shows the id.
  expect(container.textContent).not.toContain(queueId);
  // The message's text itself is unchanged.
  expect(text).toBe(
    `Is :place[Queue]{name=${queueId}} fed by :other[x]{name=x}?`,
  );
});

test("the same reference twice, and two references of one name, each read as their name", () => {
  const text = `:entity[Quick Sync]{name=web-1~a} vs :entity[Quick Sync]{name=web-1~b} vs :entity[Quick Sync]{name=web-1~a}`;
  const { container } = render(<UserMessageText>{text}</UserMessageText>);
  expect(container.textContent).toBe("Quick Sync vs Quick Sync vs Quick Sync");
  expect(container.querySelectorAll('[data-reference="entity"]')).toHaveLength(
    3,
  );
});

test("same-named type elements of different types read as their name, never their ids", () => {
  const text =
    ":typeElement[Active]{name=active type=cust-1} or :typeElement[Active]{name=active type=order-1}?";
  const { container } = render(<UserMessageText>{text}</UserMessageText>);
  expect(container.textContent).toBe("Active or Active?");
  const references = container.querySelectorAll(
    '[data-reference="typeElement"]',
  );
  expect(Array.from(references, (reference) => reference.textContent)).toEqual([
    "Active",
    "Active",
  ]);
  expect(container.textContent).not.toContain("cust-1");
  expect(container.textContent).not.toContain("order-1");
  expect(container.textContent).not.toContain("active");
});

test("a label bounded to what a directive carries reads as one reference", () => {
  const label = `${"a".repeat(1023)}…`;
  const text = `See :place[${label}]{name=${queueId}}.`;
  const { container } = render(<UserMessageText>{text}</UserMessageText>);
  const references = container.querySelectorAll('[data-reference="place"]');
  expect(references).toHaveLength(1);
  expect(references[0]?.textContent).toBe(label);
  expect(container.textContent).toBe(`See ${label}.`);
});
