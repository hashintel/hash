import { HostNotice } from "./host-notice";

/**
 * Host notice for a net whose stored document this build cannot show as it is
 * now, after a change made elsewhere.
 */
export const UnshownChangeNotice = ({ message }: { message: string }) => (
  <HostNotice>
    A change made elsewhere cannot be shown: {message} The editor shows the last
    version it could show, and editing is paused.
  </HostNotice>
);
