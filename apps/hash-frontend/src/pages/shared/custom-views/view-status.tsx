import { Banner, LoadingSpinner } from "@hashintel/ds-components";

import { DsComponentsScope } from "../ds-components-scope";

export const ViewStatus = ({ failed = false }: { failed?: boolean }) => (
  <DsComponentsScope>
    {failed ? (
      <Banner tone="warning" role="alert">
        <Banner.Description>
          Shared views could not be loaded.
        </Banner.Description>
      </Banner>
    ) : (
      <span role="status" aria-label="Loading views">
        <LoadingSpinner />
      </span>
    )}
  </DsComponentsScope>
);
