import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import { useCallback, useState } from "react";
import {
  GridLayout,
  useContainerWidth,
  verticalCompactor,
} from "react-grid-layout";

import { Button, Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { row, surface } from "../styles";
import { panelGap, positionPanels, rowHeight, savePositions } from "./layout";

import type { Lookup } from "../model";
import type { Positions } from "./layout";
import type { ReactNode } from "react";

export type Panel = {
  id: string;
  title: string;
  content: ReactNode;
  edit?: () => void;
  remove?: () => void;
};

export const PanelGrid = ({
  panels,
  grid,
  onChange,
}: {
  panels: Panel[];
  grid: Lookup["grid"];
  onChange?: (positions: Positions) => void;
}) => {
  const { width, containerRef, mounted } = useContainerWidth();
  const [tableHeight, setTableHeight] = useState<number>();
  const measureTable = useCallback((body: HTMLDivElement) => {
    // Observe the natural content, independent of the height assigned by the grid.
    const measure = () => setTableHeight(body.offsetHeight + 2);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);
  const layout = positionPanels(
    panels.map(({ id }) => id),
    grid,
    tableHeight,
  );
  const panelContent = (
    { id, title, content, edit, remove }: Panel,
    compact = false,
  ) => {
    const fitContent =
      id === "table" && !compact && !grid?.some(({ i }) => i === id);
    return (
      <div
        className={cx(
          surface,
          css({ height: "full" }),
          fitContent && css({ overflow: "auto" }),
        )}
      >
        <div
          ref={fitContent ? measureTable : undefined}
          className={cx(
            css({ display: "flex", flexDirection: "column" }),
            !fitContent && css({ height: "full" }),
          )}
        >
          {onChange && (
            <div className={cx(row, css({ px: "3", pt: "2", gap: "1" }))}>
              {!compact && (
                <div
                  className={cx(
                    "view-panel-handle",
                    row,
                    css({
                      cursor: "grab",
                      touchAction: "none",
                      color: "fg.muted",
                      flex: "1",
                      _active: { cursor: "grabbing" },
                    }),
                  )}
                  title={`Drag to move ${title}`}
                >
                  <Icon name="gripVertical" size="sm" />
                  <span className={css({ textStyle: "xs" })}>
                    {id === "table" ? "Table" : "Metric"}
                  </span>
                </div>
              )}
              {edit && (
                <Button
                  size="xs"
                  variant="ghost"
                  tone="neutral"
                  iconName="pencil"
                  aria-label={`Edit ${title}`}
                  tooltip={`Edit ${title}`}
                  onClick={edit}
                />
              )}
              <Button
                size="xs"
                variant="ghost"
                tone="neutral"
                iconName="close"
                aria-label={`Remove ${title}`}
                tooltip={`Remove ${title}`}
                onClick={remove}
              />
            </div>
          )}
          <div
            className={cx(
              css({ overflow: "auto", flex: "1", minHeight: "0" }),
              onChange && css({ px: "3", pb: "3" }),
              id === "table" && !onChange && css({ p: "3" }),
            )}
          >
            {content}
          </div>
        </div>
      </div>
    );
  };
  return (
    <div
      ref={containerRef}
      className={css({
        width: "full",
        minWidth: "0",
        "& .react-grid-item.react-grid-placeholder": {
          bg: "[rgba(0,130,255,0.18)]",
          opacity: "[1]",
          borderRadius: "lg",
        },
        "& .react-grid-item.react-draggable-dragging": {
          boxShadow: "[0 10px 30px rgba(0,0,0,0.12)]",
        },
        "& .react-resizable-handle": { zIndex: "[2]", opacity: "[0.6]" },
        "& .react-resizable-handle:hover": { opacity: "[1]" },
      })}
    >
      {mounted &&
        (width < 620 ? (
          <div className={css({ display: "grid", gap: "3" })}>
            {[...layout]
              .sort((a, b) => a.y - b.y || a.x - b.x)
              .map(({ i }) => {
                const panel = panels.find(({ id }) => id === i);
                return panel && <div key={i}>{panelContent(panel, true)}</div>;
              })}
          </div>
        ) : (
          <GridLayout
            width={width}
            layout={layout}
            compactor={verticalCompactor}
            gridConfig={{
              cols: 12,
              rowHeight,
              margin: [panelGap, panelGap],
              containerPadding: [0, 0],
            }}
            dragConfig={{ enabled: !!onChange, handle: ".view-panel-handle" }}
            resizeConfig={{ enabled: !!onChange }}
            onDragStop={(items) => onChange?.(savePositions(items))}
            onResizeStop={(items) => onChange?.(savePositions(items))}
          >
            {panels.map((panel) => (
              <div key={panel.id}>{panelContent(panel)}</div>
            ))}
          </GridLayout>
        ))}
    </div>
  );
};
