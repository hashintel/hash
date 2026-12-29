import { HostNotice } from "./host-notice";

/** Host notice for a net the browser refused to save. */
export const UnsavedChangeNotice = ({ message }: { message: string }) => (
  <HostNotice>
    Changes not saved: {message} The editor shows the last saved version.
  </HostNotice>
);
