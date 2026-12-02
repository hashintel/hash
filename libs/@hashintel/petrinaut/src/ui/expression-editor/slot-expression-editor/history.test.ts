import { describe, expect, it } from "vitest";

import { emptyHistory, recorded, stepped, type Moment } from "./history";

const at = (text: string): Moment => ({ text, selected: null });

describe("the history of the slot editor", () => {
  it("goes back through the edits and forward again", () => {
    const edited = recorded(recorded(emptyHistory, at("a")), at("a + b"));
    const back = stepped(edited, at("a + b + c"), true)!;
    expect(back.moment).toEqual(at("a + b"));
    const further = stepped(back.history, back.moment, true)!;
    expect(further.moment).toEqual(at("a"));
    expect(stepped(further.history, further.moment, true)).toBeNull();
    const forward = stepped(further.history, further.moment, false)!;
    expect(forward.moment).toEqual(at("a + b"));
    expect(stepped(forward.history, forward.moment, false)!.moment).toEqual(
      at("a + b + c"),
    );
  });

  it("has nothing to redo after a new edit", () => {
    const edited = recorded(emptyHistory, at("a"));
    const { history } = stepped(edited, at("a + b"), true)!;
    expect(stepped(recorded(history, at("a")), at("a * 2"), false)).toBeNull();
  });
});
