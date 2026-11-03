/** The model and the effort a question goes out with. */

import { modelGroups } from "../models";

import type { CatalogueEntry, Effort } from "../protocol";

const efforts: Effort[] = ["low", "medium", "high", "max"];

export const ModelPicker = ({
  catalogue,
  value,
  onChange,
}: {
  catalogue: CatalogueEntry[];
  value: string;
  onChange: (model: string) => void;
}) => (
  <label className="pnd-chat-picker">
    <span className="sr-only">Model</span>
    <select
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    >
      {modelGroups(catalogue, value).map((group) => (
        <optgroup
          key={group.provider}
          label={group.ready ? group.label : `${group.label} (needs a key)`}
        >
          {group.models.map((model) => (
            <option key={model.id} value={model.id}>
              {model.label}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  </label>
);

export const EffortPicker = ({
  value,
  onChange,
}: {
  value: Effort;
  onChange: (effort: Effort) => void;
}) => (
  <label className="pnd-chat-picker">
    <span className="sr-only">Effort</span>
    <select
      value={value}
      onChange={(event) => onChange(event.currentTarget.value as Effort)}
    >
      {efforts.map((effort) => (
        <option key={effort} value={effort}>
          {effort} effort
        </option>
      ))}
    </select>
  </label>
);
