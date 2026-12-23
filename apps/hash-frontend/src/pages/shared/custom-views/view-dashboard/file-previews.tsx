import {
  Button,
  SegmentedControl,
  Select,
  TextInput,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";

import { maxFilePreviews } from "../model";
import { heading, hint, row, stack, surface } from "../styles";
import { LinkedFile } from "./linked-file";
import { EditableItem, Reorder } from "./sortable";

import type { Editing } from "../editing-dashboard";
import type { FilePreview } from "../model";
import type { BaseUrl, EntityId } from "@blockprotocol/type-system";

const Controls = ({
  item,
  links,
  update,
}: {
  item: FilePreview;
  links: Editing["linkTypes"];
  update: (next: FilePreview) => void;
}) => {
  const types = links.map(({ url, title }) => ({ value: url, text: title }));
  if (item.linkType && !types.some(({ value }) => value === item.linkType)) {
    types.push({
      value: item.linkType,
      text: item.linkType.split("/").at(-2) ?? item.linkType,
    });
  }
  return (
    <div className={stack}>
      <TextInput
        size="sm"
        aria-label="File preview title"
        placeholder="File preview title"
        maxLength={64}
        value={item.label ?? ""}
        onChange={(label) => update({ ...item, label })}
      />
      <div className={row}>
        <SegmentedControl
          size="sm"
          aria-label="File link direction"
          value={item.direction}
          items={[
            { value: "outgoing", label: "From this entity" },
            { value: "incoming", label: "To this entity" },
          ]}
          onChange={(direction) => update({ ...item, direction })}
        />
        <Select<BaseUrl | "any">
          size="sm"
          required
          width="fitContent"
          aria-label="File link type"
          searchable={types.length > 8}
          items={[{ value: "any", text: "Any link type" }, ...types]}
          value={item.linkType ?? "any"}
          onChange={(value) =>
            update({ ...item, linkType: value === "any" ? undefined : value })
          }
        />
        <Select<NonNullable<FilePreview["format"]> | "any">
          size="sm"
          required
          width="fitContent"
          aria-label="File format"
          items={[
            { value: "any", text: "All files" },
            { value: "image", text: "Images" },
            { value: "pdf", text: "PDFs" },
            { value: "docx", text: "Word documents" },
          ]}
          value={item.format ?? "any"}
          onChange={(value) =>
            update({ ...item, format: value === "any" ? undefined : value })
          }
        />
      </div>
      <p className={hint}>
        Each viewer sees the files they can access on the entity they open.
      </p>
    </div>
  );
};

export const FilePreviews = ({
  items,
  entityId,
  editing,
}: {
  items: FilePreview[];
  entityId?: EntityId;
  editing?: Editing;
}) => {
  const change = (filePreviews: FilePreview[]) =>
    editing?.editor.updateLayout({
      ...editing.editor.current.layout,
      filePreviews,
    });
  if (!editing && !items.length) {
    return null;
  }
  return (
    <section className={stack} aria-label="File previews">
      {editing && (
        <div className={row}>
          <h3 className={heading}>Linked files</h3>
          {items.length < maxFilePreviews && (
            <Button
              size="sm"
              variant="subtle"
              tone="brand"
              iconName="plus"
              onClick={() =>
                change([
                  ...items,
                  { id: generateUuid(), direction: "outgoing" },
                ])
              }
            >
              Add file preview
            </Button>
          )}
        </div>
      )}
      <Reorder
        items={items}
        id={(item) => item.id}
        onChange={editing ? change : undefined}
      >
        {items.map((item, index) => {
          const title = item.label?.trim();
          const content = (
            <div className={cx(stack, css({ p: "3" }))}>
              {editing ? (
                <Controls
                  item={item}
                  links={editing.linkTypes}
                  update={(next) =>
                    change(
                      items.map((other) =>
                        other.id === item.id ? next : other,
                      ),
                    )
                  }
                />
              ) : title ? (
                <h3 className={heading}>{title}</h3>
              ) : null}
              {entityId ? (
                <LinkedFile
                  key={JSON.stringify([
                    entityId,
                    item.direction,
                    item.linkType,
                    item.format,
                  ])}
                  preview={item}
                  entityId={entityId}
                />
              ) : (
                <p className={hint}>
                  Choose an example entity to preview its files.
                </p>
              )}
            </div>
          );
          return (
            <div className={surface} key={item.id}>
              {editing ? (
                <EditableItem
                  id={item.id}
                  title={title ?? `file preview ${index + 1}`}
                  edit={null}
                  onRemove={() =>
                    change(items.filter((other) => other.id !== item.id))
                  }
                >
                  {content}
                </EditableItem>
              ) : (
                content
              )}
            </div>
          );
        })}
      </Reorder>
    </section>
  );
};
