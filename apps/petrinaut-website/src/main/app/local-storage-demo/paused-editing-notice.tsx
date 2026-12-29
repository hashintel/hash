import { HostNotice } from "./host-notice";

/** Host notice for a net that takes no edit, with the reason. */
export const PausedEditingNotice = ({ message }: { message: string }) => (
  <HostNotice>{message} Editing is paused.</HostNotice>
);
