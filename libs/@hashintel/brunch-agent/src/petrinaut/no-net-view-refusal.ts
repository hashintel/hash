import { getLatestNetDefinitionToolName } from "@hashintel/petrinaut-core";

import { netReaderToolNames } from "./net-readers";

/** Why a change with no current view of the net in context was not started, naming the reads that give one. */
export const noNetViewRefusalNaming = (reads: string) =>
  `Not started: no current view of the net is in your context, either because none was read or because it was compacted away. Read the net (${reads}), then make the change.`;

/** Why a change with no current view of the net in context was not started, naming the Petrinaut website's reads. */
export const petrinautNoNetViewRefusal = noNetViewRefusalNaming(
  `${netReaderToolNames.outline}, ${netReaderToolNames.structure} or ${getLatestNetDefinitionToolName}`,
);
