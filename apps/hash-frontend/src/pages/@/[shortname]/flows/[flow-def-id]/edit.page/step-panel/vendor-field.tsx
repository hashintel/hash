import { Form, Select } from "@hashintel/ds-components";

import type { SelectItem } from "@hashintel/ds-components";

type Vendor = "openAi" | "clef" | "jev";

/* Only OpenAI's models make decisions yet. The others are listed so people know they are coming. */
const vendorItems: SelectItem<Vendor>[] = [
  { value: "openAi", text: "OpenAI" },
  { value: "clef", text: "Clef (not yet supported)", disabled: true },
  { value: "jev", text: "Jev (not yet supported)", disabled: true },
];

/**
 * Which vendor's model Classify uses, and what each run sends it. Shown only: it is always OpenAI, so nothing is
 * saved on the step.
 */
export const VendorField = () => (
  <Form.Field
    size="sm"
    layout="inline"
    label="Model"
    descriptionBottom="Each run sends the text, or the entities' types and selected properties, to OpenAI, along with the instructions, categories and any category descriptions."
  >
    <Select<Vendor>
      size="sm"
      required
      items={vendorItems}
      value="openAi"
      onChange={() => {}}
    />
  </Form.Field>
);
