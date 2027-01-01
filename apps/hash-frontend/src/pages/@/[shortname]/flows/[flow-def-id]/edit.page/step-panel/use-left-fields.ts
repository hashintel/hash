import { useState } from "react";

import type { FocusEvent, MouseEvent } from "react";

/** Which of a panel's `PanelField`s focus has moved on from. */
export const useLeftFields = () => {
  const [{ focused, left }, setFields] = useState<{
    focused: string | null;
    left: ReadonlySet<string>;
  }>({ focused: null, left: new Set() });

  const moveTo = (name: string | null) => {
    if (name !== focused) {
      setFields({
        focused: name,
        left: focused === null ? left : new Set([...left, focused]),
      });
    }
  };

  /* A field's menu is drawn outside the panel. */
  const isBesideFields = (panel: Element, target: EventTarget) =>
    target instanceof Element &&
    panel.contains(target) &&
    !target.closest("[data-panel-field]");

  return {
    hasLeft: (name: string) => left.has(name),
    onFieldFocus: moveTo,
    /** For the panel: focus on a part of it that's in no field. */
    onPanelFocus: ({ currentTarget, target }: FocusEvent) => {
      if (isBesideFields(currentTarget, target)) {
        moveTo(null);
      }
    },
    /** For the panel: a click beside its fields, which moves focus to nothing. */
    onPanelClick: ({ currentTarget, target }: MouseEvent) => {
      if (isBesideFields(currentTarget, target)) {
        moveTo(null);
      }
    },
  };
};
