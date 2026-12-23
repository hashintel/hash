/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { createObjectViewRegistry } from "../../object-views/object-view-registry";
import { ObjectViewsContext } from "../../object-views/use-object-view";
import { type CellRowActions, NotebookCell } from "./notebook-cell";

afterEach(cleanup);

const actions: CellRowActions = {
  select: () => {},
  setExpanded: () => {},
  focusRow: () => {},
  navigate: () => {},
  focusSearch: () => {},
};

it("registers the cell as a view of its entity", () => {
  const objectViews = createObjectViewRegistry();
  const { container } = render(
    <ObjectViewsContext value={objectViews}>
      <NotebookCell
        cellId="infected"
        kind="place"
        iconColor={undefined}
        name="Infected"
        summary=""
        isSelected={false}
        isExpanded={false}
        isDimmed={false}
        nameMatchIndices={null}
        directDependents={0}
        transitiveDependents={0}
        tabIndex={0}
        actionsRef={{ current: actions }}
      >
        {null}
      </NotebookCell>
    </ObjectViewsContext>,
  );

  expect(objectViews.elementsOf({ type: "place", id: "infected" })).toEqual([
    container.firstElementChild,
  ]);
});
