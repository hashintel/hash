import { use, useMemo, type ReactNode } from "react";

import {
  createPetrinaut,
  type DocHandleState,
  type PetrinautDocHandle,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { createLanguageServerWorker } from "@hashintel/petrinaut-core/workers/lsp";

import { SDCPNContext } from "../document/sdcpn-context";
import { createLease, useLeased } from "../shared/lease";
import { constantStore } from "../shared/use-store";
import { LanguageClientProvider } from "./provider";

/** A document that holds `net` as given, ids included, and never changes. */
const fixedDocument = (id: string, net: SDCPN): PetrinautDocHandle => ({
  id,
  state: constantStore<DocHandleState>("ready"),
  whenReady: () => Promise.resolve(),
  doc: () => net,
  change: () => {},
  subscribe: () => () => {},
});

/**
 * For a story that mounts no editor: the language client of a language
 * server, in a worker, that checks the net of the `SDCPNContext` above. Keep
 * that net the same object from one render to the next: another net starts
 * another server.
 */
export const LanguageClientStoryProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  const { petriNetId, petriNetDefinition } = use(SDCPNContext);
  // `useMemo`: one server per net is a requirement, not an optimisation left
  // to the compiler.
  const instanceLease = useMemo(
    () =>
      createLease(() =>
        createPetrinaut({
          document: fixedDocument(
            petriNetId ?? "story-net",
            petriNetDefinition,
          ),
          languageServer: createLanguageServerWorker,
        }),
      ),
    [petriNetId, petriNetDefinition],
  );
  const { language } = useLeased(instanceLease);

  return (
    <LanguageClientProvider language={language}>
      {children}
    </LanguageClientProvider>
  );
};
