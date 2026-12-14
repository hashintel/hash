import { VerticalSubViewsContainer } from "../../../../../sub-view/vertical-sub-views-container";
import { EnumPropertiesContext } from "./context";
import { enumSubViews } from "./sub-views";

import type { EnumDefinition } from "@hashintel/petrinaut-core";

/** The properties of an enum of the net: its name and the values it lists. */
export const EnumProperties: React.FC<{ definition: EnumDefinition }> = ({
  definition,
}) => (
  <EnumPropertiesContext value={{ definition }}>
    <VerticalSubViewsContainer name="enum-properties" subViews={enumSubViews} />
  </EnumPropertiesContext>
);
