import { useRef, useState } from "react";

import { Button, Form, Popover, TextInput } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { hint, stack } from "../styles";

import type { BaseUrl } from "@blockprotocol/type-system";

export const EditItem = ({
  kind,
  item,
  alternatives,
  label,
  titleFor,
  sampleFor,
  onApply,
}: {
  kind: "column" | "property";
  item: BaseUrl;
  alternatives: BaseUrl[];
  label?: string;
  titleFor: (value: BaseUrl) => string;
  sampleFor: (value: BaseUrl) => string;
  onApply: (value: BaseUrl, label?: string) => void;
}) => {
  const trigger = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState<{ value: BaseUrl; name: string }>();
  const [search, setSearch] = useState("");
  const selected = draft?.value ?? item;
  const options = [item, ...alternatives];
  const filtered = options.filter((value) =>
    titleFor(value).toLowerCase().includes(search.trim().toLowerCase()),
  );
  const close = () => {
    setDraft(undefined);
    setSearch("");
  };
  const name = draft?.name.trim() ? draft.name.trim() : undefined;
  const changed = selected !== item || name !== label;
  const apply = () => {
    if (changed) {
      onApply(selected, name);
    }
    close();
  };

  return (
    <>
      <Button
        ref={trigger}
        size="xs"
        variant="ghost"
        tone="neutral"
        iconName="pencil"
        tooltip={`Edit ${kind} ${label ?? titleFor(item)}`}
        aria-expanded={!!draft}
        onClick={() =>
          draft ? close() : setDraft({ value: item, name: label ?? "" })
        }
      />
      {draft && (
        <Popover triggerRef={trigger} onClose={close} position="bottom-end">
          <Popover.Container
            className={css({
              width: "[min(320px,90vw)]",
              maxHeight: "[min(85vh,480px)]",
            })}
          >
            <Popover.Header title={`Edit ${kind}`} />
            <Popover.Body>
              <div className={stack}>
                <Form.Field size="sm" label="Display name">
                  <TextInput
                    size="sm"
                    width="fullWidth"
                    maxLength={64}
                    placeholder={titleFor(selected)}
                    value={draft.name}
                    onChange={(value) => setDraft({ ...draft, name: value })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        apply();
                      }
                    }}
                  />
                </Form.Field>
                {options.length > 8 && (
                  <TextInput
                    size="sm"
                    width="fullWidth"
                    aria-label="Search properties"
                    placeholder="Search properties…"
                    value={search}
                    onChange={setSearch}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                      }
                    }}
                  />
                )}
                <div
                  className={css({
                    display: "flex",
                    flexDirection: "column",
                    gap: "1",
                    maxHeight: "[176px]",
                    overflowY: "auto",
                  })}
                >
                  {filtered.map((value) => {
                    const active = selected === value;
                    return (
                      <Button
                        key={value}
                        size="sm"
                        variant={active ? "subtle" : "ghost"}
                        tone={active ? "brand" : "neutral"}
                        aria-pressed={active}
                        className={css({
                          width: "full",
                          justifyContent: "space-between",
                          flexShrink: "0",
                        })}
                        suffix={
                          <span
                            className={cx(
                              hint,
                              css({ maxWidth: "[90px]", truncate: true }),
                            )}
                          >
                            {sampleFor(value)}
                          </span>
                        }
                        onClick={() => setDraft({ ...draft, value })}
                      >
                        {titleFor(value)}
                      </Button>
                    );
                  })}
                  {!filtered.length && (
                    <span className={hint}>No matching properties</span>
                  )}
                </div>
              </div>
            </Popover.Body>
            <Popover.Footer
              actions={
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    tone="neutral"
                    onClick={close}
                  >
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    tone="brand"
                    onClick={apply}
                    disabled={!changed}
                  >
                    Apply
                  </Button>
                </>
              }
            />
          </Popover.Container>
        </Popover>
      )}
    </>
  );
};
