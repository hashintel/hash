import { describe, expect, test } from "vitest";

import {
  hashPetrinautTools,
  hashProcessEditorId,
} from "../../../contracts/hosts/hash/petrinaut-tools";
import { resolveBrunchToolPresentation } from "./brunch-tool-presentation";
import { toToolRenderItem, type ToolCallFacts } from "./tool-call-words";

/** A call whose input is still written, one running, or one with its result. */
type Stage = "writing" | "running" | "done";

const row = (
  toolName: string,
  stage: Stage,
  args: ToolCallFacts["args"],
  result?: unknown,
) =>
  toToolRenderItem(
    {
      toolName,
      toolCallId: `${toolName}-call`,
      args,
      result,
      argsStatus: stage === "writing" ? "streaming" : "complete",
      status: stage === "done" ? { type: "complete" } : { type: "running" },
    },
    { resolveToolPresentation: resolveBrunchToolPresentation },
  );

const place = {
  id: "queue",
  name: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  targetComponentId: null,
};
const onEditor = <Input extends object>(input: Input) => ({
  editor_id: hashProcessEditorId,
  ...input,
});

describe("HASH's Petrinaut tool rows", () => {
  test("present a create as the canonical operation it runs", () => {
    const hash = row("petrinaut_create_place", "running", onEditor(place));
    const canonical = row("addPlace", "running", place);

    expect(hash.summary).toEqual(canonical.summary);
    // No result yet, so it names the requested action, as the canonical row does.
    expect(hash.summary.title).toBe("Add place Queue");
    expect(hash.tone).toBe(canonical.tone);
  });

  test("present a removal with the canonical removal's tone", () => {
    const input = { placeId: "queue", targetComponentId: null };
    const hash = row("petrinaut_remove_place", "running", {
      ...input,
      editor_id: hashProcessEditorId,
    });
    const canonical = row("removePlace", "running", input);

    expect(hash.summary).toEqual(canonical.summary);
    expect(hash.tone).toBe("danger");
  });

  test("present a merged update as every canonical call it makes", () => {
    const hash = row(
      "petrinaut_update_place",
      "running",
      onEditor({
        placeId: "queue",
        update: { name: "Line" },
        position: { x: 10, y: 20 },
        targetComponentId: null,
      }),
    );
    const fields = row("updatePlace", "running", {
      placeId: "queue",
      update: { name: "Line" },
      targetComponentId: null,
    });
    const position = row("updatePlacePosition", "running", {
      placeId: "queue",
      position: { x: 10, y: 20 },
      targetComponentId: null,
    });

    expect(hash.summary.title).toBe(
      `${fields.summary.title}; ${position.summary.title}`,
    );
    expect(hash.summary.target).toEqual(fields.summary.target);
  });

  test("keep the page's applied output once it settles", () => {
    expect(
      row("petrinaut_create_place", "done", onEditor(place), {
        applied: true,
        title: "Added place Queue",
      }).summary.title,
    ).toBe("Added place Queue");
  });

  test("present a read as its canonical read, not as the net's title", () => {
    const read = row(
      "petrinaut_get_net",
      "done",
      onEditor({ detail: "outline" }),
      { title: "Clinic", definition: {}, extensions: {} },
    );

    expect(read.summary.title).toBe("Checked latest net definition");
    expect(read.tone).toBe("neutral");
  });

  test("name a streaming call by its operation, not its model-facing name", () => {
    expect(row("petrinaut_create_place", "writing", {}).summary).toEqual({
      title: "Add place",
    });
    // The website's agent keeps Petrinaut's names, and its streaming rows.
    expect(row("addPlace", "writing", {}).summary).toEqual({
      title: "addPlace",
    });
  });

  test("present an experiment by its name and outcome", () => {
    const request = onEditor({ name: "Peak load" });

    expect(
      row("petrinaut_create_experiment", "running", request).summary.title,
    ).toBe("Running experiment Peak load");
    expect(
      row("petrinaut_create_experiment", "done", request, {
        status: "complete",
        experimentId: "experiment-1",
        name: "Peak load",
        runsCompleted: 8,
        metrics: [],
      }).summary.title,
    ).toBe("Ran experiment Peak load");
  });

  test.each(Object.keys(hashPetrinautTools))(
    "%s never presents under its model-facing name",
    (toolName) => {
      for (const [state, input] of [
        ["writing", {}],
        ["running", onEditor({})],
      ] as const) {
        const { title } = row(toolName, state, input).summary;
        expect(title).not.toMatch(/petrinaut_/iu);
        expect(title).not.toBe(toolName);
      }
    },
  );
});

describe("HASH's other tool rows", () => {
  test.each([
    ["hash_query_entities", "Looked up entities in HASH"],
    ["hash_query_entity_types", "Looked up entity types in HASH"],
    ["hash_query_webs", "Listed your HASH webs"],
    ["hash_count_entities", "Counted entities in HASH"],
    ["app_save_net", "Saved the net"],
    ["ledger_query", "Read the Ledger"],
    ["ledger_query_basis", "Checked recorded basis"],
  ])("%s is titled %s", (toolName, title) => {
    expect(row(toolName, "done", {}, { status: "saved" }).summary.title).toBe(
      title,
    );
  });
});
