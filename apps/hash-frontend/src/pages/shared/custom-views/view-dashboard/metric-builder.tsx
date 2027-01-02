import { useState } from "react";

import {
  Button,
  Form,
  SegmentedControl,
  TextInput,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { metricKey } from "../model";
import { heading, hint, row, stack, surface } from "../styles";
import { MetricValue } from "./metric-value";
import { metricTitle } from "./metrics";

import type { Editing } from "../editing-dashboard";
import type { Metric } from "../model";
import type { MetricContext, MetricMode } from "./metrics";
import type { BaseUrl } from "@blockprotocol/type-system";

export const MetricBuilder = ({
  editing,
  metrics,
  context,
  initial,
  mode,
  onApply,
  onCancel,
}: {
  editing: Editing;
  metrics: Metric[];
  context: MetricContext;
  initial?: Metric;
  mode: MetricMode;
  onApply: (item: Metric) => void;
  onCancel: () => void;
}) => {
  const [kind, setKind] = useState(mode);
  const [name, setName] = useState(initial?.label ?? "");
  const numeric = editing.columns.filter((item) => item.numeric);
  const [property, setProperty] = useState<BaseUrl | undefined>(
    initial && "property" in initial ? initial.property : numeric[0]?.url,
  );
  const [linkType, setLinkType] = useState<BaseUrl | undefined>(
    initial && "linkType" in initial ? initial.linkType : undefined,
  );
  const [direction, setDirection] = useState<"incoming" | "outgoing">(
    initial && "direction" in initial ? initial.direction : "incoming",
  );
  const [order, setOrder] = useState<"highest" | "lowest">(
    initial?.operation === "lowest" ? "lowest" : "highest",
  );
  const [calculation, setCalculation] = useState<"count" | "sum" | "average">(
    initial?.operation === "sum" || initial?.operation === "average"
      ? initial.operation
      : !initial &&
          metrics.some((metric) => metric.operation === "count") &&
          numeric.length
        ? "sum"
        : "count",
  );
  const [search, setSearch] = useState("");
  const links = kind === "connections";
  const options = links ? editing.linkTypes : numeric;
  const operation = kind === "summary" ? calculation : order;
  const metric: Metric | undefined = links
    ? linkType
      ? { operation: order, direction, linkType }
      : undefined
    : operation === "count"
      ? { operation }
      : property
        ? { operation, property }
        : undefined;
  const duplicate =
    metric &&
    metrics.some(
      (item) => item !== initial && metricKey(item) === metricKey(metric),
    );
  const filtered = options.filter(({ title }) =>
    title.toLowerCase().includes(search.toLowerCase().trim()),
  );
  const selected = links ? linkType : property;
  const label = name.trim() || undefined;
  const apply = () => {
    if (metric && !duplicate) {
      onApply({ ...metric, label });
    }
  };
  return (
    <div
      className={cx(surface, stack, css({ p: "5" }))}
      role="presentation"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <div className={row}>
        <h3 className={heading}>{initial ? "Edit metric" : "New metric"}</h3>
        <SegmentedControl
          size="sm"
          aria-label="Metric type"
          value={kind}
          items={[
            { value: "summary", label: "Summary" },
            { value: "rank", label: "By property" },
            { value: "connections", label: "By link count" },
          ]}
          onChange={(next) => {
            setKind(next);
            setSearch("");
          }}
        />
      </div>
      <div
        className={css({
          display: "grid",
          gridTemplateColumns: "[repeat(auto-fit,minmax(min(100%,290px),1fr))]",
          gap: "6",
        })}
      >
        <div className={stack}>
          <div className={row}>
            {kind === "summary" ? (
              <SegmentedControl
                size="sm"
                aria-label="Calculation"
                value={calculation}
                onChange={setCalculation}
                items={[
                  { value: "count", label: "Count" },
                  { value: "sum", label: "Total" },
                  { value: "average", label: "Average" },
                ]}
              />
            ) : (
              <>
                <span className={hint}>Show the {context.singular} with</span>
                <SegmentedControl
                  size="sm"
                  aria-label="Rank order"
                  value={order}
                  onChange={setOrder}
                  items={[
                    {
                      value: "highest",
                      label: links ? "Most links" : "Highest value",
                    },
                    {
                      value: "lowest",
                      label: links ? "Fewest links" : "Lowest value",
                    },
                  ]}
                />
              </>
            )}
          </div>
          {links && (
            <>
              <div className={row}>
                <SegmentedControl
                  size="sm"
                  aria-label="Link direction"
                  value={direction}
                  onChange={setDirection}
                  items={[
                    { value: "incoming", label: "Incoming" },
                    { value: "outgoing", label: "Outgoing" },
                  ]}
                />
                <span className={hint}>
                  {direction === "incoming"
                    ? "Other entity →"
                    : `${context.singular} →`}{" "}
                  {linkType ? context.linkTitle(linkType) : "link"} →{" "}
                  {direction === "incoming" ? context.singular : "Other entity"}
                </span>
              </div>
              <p className={hint}>
                Count each connected entity once. For employees, choose incoming
                “Employed by” links.
              </p>
            </>
          )}
          {operation !== "count" && (
            <div className={stack}>
              {options.length > 8 && (
                <TextInput
                  size="sm"
                  width="fullWidth"
                  value={search}
                  onChange={setSearch}
                  aria-label={links ? "Search link types" : "Search properties"}
                  placeholder={links ? "Find a link type…" : "Find a property…"}
                />
              )}
              <div
                className={cx(
                  row,
                  css({ maxHeight: "[150px]", overflowY: "auto", p: "1" }),
                )}
              >
                {filtered.map(({ url, title }) => (
                  <Button
                    key={url}
                    size="sm"
                    variant="subtle"
                    tone={selected === url ? "brand" : "neutral"}
                    aria-pressed={selected === url}
                    onClick={() =>
                      links ? setLinkType(url) : setProperty(url)
                    }
                  >
                    {title}
                  </Button>
                ))}
                {!filtered.length && (
                  <span className={hint}>
                    {search
                      ? "No matches"
                      : links
                        ? "No available link types"
                        : "No numeric properties. Try a link count instead."}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
        <div className={stack}>
          <Form.Field size="sm" label="Display name">
            <TextInput
              size="sm"
              maxLength={64}
              width="fullWidth"
              placeholder={
                metric ? metricTitle(metric, context) : "Name this metric"
              }
              value={name}
              onChange={setName}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  apply();
                }
              }}
            />
          </Form.Field>
          <div
            className={css({
              bg: "bgSolid.surface",
              borderRadius: "md",
              px: "4",
              py: "2",
            })}
            aria-live="polite"
          >
            {metric ? (
              <MetricValue metric={{ ...metric, label }} context={context} />
            ) : (
              <p className={hint}>
                {links ? "Select a link type" : "Select a property"} to preview
                the result.
              </p>
            )}
          </div>
        </div>
      </div>
      <div className={cx(row, css({ justifyContent: "flex-end" }))}>
        {duplicate && (
          <span className={hint}>This metric is already in the view.</span>
        )}
        <Button size="sm" variant="ghost" tone="neutral" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="sm"
          tone="brand"
          disabled={!metric || duplicate}
          onClick={apply}
        >
          {initial ? "Apply changes" : "Add to view"}
        </Button>
      </div>
    </div>
  );
};
