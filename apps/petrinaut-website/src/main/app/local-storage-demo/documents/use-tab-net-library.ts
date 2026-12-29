import { useEffect, useState } from "react";

import { type NetLibrary, tabNetLibrary } from "./net-library";

/** This tab's library of nets: still opening, open, or refused by the browser. */
export type TabNetLibraryState =
  | { readonly state: "loading" }
  | { readonly state: "ready"; readonly library: NetLibrary }
  | { readonly state: "failed"; readonly message: string };

/** This tab's library of nets, once the browser's storage is open. */
export const useTabNetLibrary = (): TabNetLibraryState => {
  const [state, setState] = useState<TabNetLibraryState>({ state: "loading" });

  // Opening the library loads Automerge and reads the browser's database.
  useEffect(() => {
    let stale = false;
    tabNetLibrary().then(
      (library) => {
        if (!stale) {
          setState({ state: "ready", library });
        }
      },
      (error: unknown) => {
        if (!stale) {
          setState({
            state: "failed",
            message: error instanceof Error ? error.message : String(error),
          });
        }
      },
    );
    return () => {
      stale = true;
    };
  }, []);

  return state;
};
