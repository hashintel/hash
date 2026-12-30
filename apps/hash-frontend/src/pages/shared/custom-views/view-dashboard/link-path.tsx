import { SegmentedControl, Select } from "@hashintel/ds-components";

import { hint, row } from "../styles";

import type { Editing } from "../editing-dashboard";
import type { Lookup } from "../model";
import type { BaseUrl } from "@blockprotocol/type-system";

const direct = "direct";

export const LinkPath = ({
  lookup,
  choices,
  onChange,
}: {
  lookup: Lookup;
  choices: Editing["choices"];
  onChange: (next: Lookup) => void;
}) => {
  const { through } = lookup;
  const types = choices.map(({ schema, metadata }) => ({
    value: metadata.recordId.baseUrl,
    text: schema.title,
  }));
  if (through && !types.some(({ value }) => value === through.typeBaseUrl)) {
    types.push({
      value: through.typeBaseUrl,
      text: through.typeBaseUrl.split("/").at(-2) ?? through.typeBaseUrl,
    });
  }
  const title = types.find(({ value }) => value === through?.typeBaseUrl)?.text;
  return (
    <div className={row}>
      <span className={hint}>Linked through</span>
      <Select<BaseUrl | typeof direct>
        size="sm"
        required
        width="fitContent"
        aria-label="Linked through"
        searchable={types.length > 8}
        items={[{ value: direct, text: "Nothing (direct link)" }, ...types]}
        value={through?.typeBaseUrl ?? direct}
        onChange={(value) =>
          onChange({
            ...lookup,
            through:
              !value || value === direct
                ? undefined
                : {
                    typeBaseUrl: value,
                    direction: through?.direction ?? "outgoing",
                  },
          })
        }
      />
      {through && (
        <SegmentedControl
          size="sm"
          aria-label="Second link direction"
          items={[
            { value: "outgoing", label: `From ${title}` },
            { value: "incoming", label: `To ${title}` },
          ]}
          value={through.direction}
          onChange={(direction) =>
            onChange({ ...lookup, through: { ...through, direction } })
          }
        />
      )}
    </div>
  );
};
