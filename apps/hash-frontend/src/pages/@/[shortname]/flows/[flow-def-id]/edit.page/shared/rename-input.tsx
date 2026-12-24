import { useRef, useState } from "react";

import { TextInput } from "@hashintel/ds-components";
import { cva } from "@hashintel/ds-helpers/css";

const renameInput = cva({
  base: {
    minWidth: "0",
    /* The name grows with its text, so a long one is cut with an ellipsis instead of overflowing its container. */
    "& *": { maxWidth: "full" },
    "& input": { textOverflow: "ellipsis" },
  },
  variants: {
    weight: {
      normal: { fontWeight: "normal" },
      medium: { fontWeight: "medium" },
    },
  },
});

/**
 * A name edited in place: it reads as text with a pen icon, and is typed into when clicked. Escape, or leaving it
 * blank or unchanged, keeps the name it had when editing began, which a reload after a conflict may have changed
 * meanwhile. Auto-focused, as for something just added, it starts with the name selected, to be typed over.
 */
export const RenameInput = ({
  value,
  placeholder,
  autoFocus = false,
  ariaLabel,
  editIcon = true,
  weight = "medium",
  onRename,
}: {
  value: string;
  placeholder?: string;
  autoFocus?: boolean;
  ariaLabel: string;
  /** Whether a pen shows it can be renamed; without it, only hovering does. */
  editIcon?: boolean;
  /** `normal` where the name is a field's label. */
  weight?: "normal" | "medium";
  onRename: (name: string) => void;
}) => {
  const [editing, setEditing] = useState<{
    from: string;
    typed: string;
  } | null>(null);
  const cancelledRef = useRef(false);
  const selectOnFocusRef = useRef(autoFocus);

  return (
    <TextInput
      variant="subtle"
      size="sm"
      width="fitContent"
      showEditIcon={editIcon}
      autoFocus={autoFocus}
      aria-label={ariaLabel}
      placeholder={placeholder}
      className={renameInput({ weight })}
      value={editing?.typed ?? value}
      onFocus={(event) => {
        setEditing({ from: value, typed: value });

        if (selectOnFocusRef.current) {
          selectOnFocusRef.current = false;
          event.target.select();
        }
      }}
      onChange={(typed) =>
        setEditing((current) => current && { ...current, typed })
      }
      onKeyDown={(event) => {
        if (
          (event.key !== "Enter" && event.key !== "Escape") ||
          event.nativeEvent.isComposing
        ) {
          return;
        }

        cancelledRef.current = event.key === "Escape";

        if (event.currentTarget instanceof HTMLElement) {
          event.currentTarget.blur();
        }
      }}
      onBlur={() => {
        const renamed = editing?.typed.trim();

        if (!cancelledRef.current && renamed && renamed !== editing?.from) {
          onRename(renamed);
        }

        cancelledRef.current = false;
        setEditing(null);
      }}
    />
  );
};
