import { useState } from "react";

import { Button, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { heading, hint, row } from "../styles";

import type { ReactNode } from "react";

type Choice = { id: string; label: string; sample?: string; onAdd: () => void };
export const AddItems = ({
  title,
  action,
  options,
  limit,
  children,
}: {
  title: ReactNode;
  action: string;
  options: Choice[];
  limit?: boolean;
  children?: ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const close = () => {
    setOpen(false);
    setQuery("");
  };
  const filtered = options.filter((option) =>
    option.label.toLowerCase().includes(query.toLowerCase().trim()),
  );
  return (
    <div
      className={css({ display: "flex", flexDirection: "column", gap: "2" })}
      role="group"
      aria-label={action}
      onKeyDownCapture={(event) => {
        if (open && event.key === "Escape") {
          event.stopPropagation();
          close();
        }
      }}
    >
      <div className={row}>
        {title != null && <h3 className={heading}>{title}</h3>}
        {children}
        {!limit && (
          <Button
            size="sm"
            variant="subtle"
            tone="brand"
            iconName={open ? "close" : "plus"}
            aria-expanded={open}
            onClick={() => (open ? close() : setOpen(true))}
          >
            {open ? "Close" : action}
          </Button>
        )}
      </div>
      {open && !limit && (
        <div
          className={css({
            display: "flex",
            flexDirection: "column",
            gap: "2",
            p: "3",
            bg: "bgSolid.min",
            border: "[1px solid]",
            borderColor: "bd.subtle",
            borderRadius: "md",
          })}
        >
          {options.length > 10 && (
            <TextInput
              width="fullWidth"
              placeholder="Search…"
              size="sm"
              autoFocus
              aria-label={`Search options for ${action}`}
              value={query}
              onChange={setQuery}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (filtered.length === 1) {
                    filtered[0]?.onAdd();
                    close();
                  }
                }
              }}
            />
          )}
          <div
            className={css({
              display: "flex",
              flexWrap: "wrap",
              gap: "2",
              maxHeight: "[180px]",
              overflowY: "auto",
            })}
          >
            {filtered.map(({ id, label, sample, onAdd }) => (
              <Button
                key={id}
                size="sm"
                variant="subtle"
                tone="neutral"
                iconName="plus"
                onClick={() => {
                  onAdd();
                  close();
                }}
              >
                {label}
                {sample && (
                  <span
                    className={css({
                      color: "fg.muted",
                      ml: "2",
                      maxWidth: "[160px]",
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      display: "inline-block",
                      verticalAlign: "bottom",
                    })}
                  >
                    {sample}
                  </span>
                )}
              </Button>
            ))}
            {!filtered.length && (
              <span className={hint}>
                {options.length
                  ? "No matches. Try a different search."
                  : "No more options for this type."}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
