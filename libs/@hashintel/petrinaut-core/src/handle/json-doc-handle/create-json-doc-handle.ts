import {
  generatePetrinautId,
  toPetrinautId,
} from "../../document/petrinaut-id";
import { normalizeSDCPN } from "../../file-format/sdcpn-input";
import { applyPatches } from "../../patches";
import { createReadableStore } from "../../store";

import type { PetrinautHandleCapabilities } from "../../extensions/extensions";
import type { SDCPNInput } from "../../file-format/sdcpn-input";
import type { SDCPN } from "../../types/sdcpn";
import type {
  ChangeDetails,
  DocChangeEvent,
  DocumentId,
  NetChange,
  PetrinautDocHandle,
} from "../types";

export type CreateJsonDocHandleOptions = {
  /**
   * Net id. Any id that is not a UUID is converted with `toPetrinautId`, so
   * `handle.id` may differ from it. Defaults to a fresh random UUID.
   */
  id?: DocumentId;
  /**
   * Initial document. Accepts a loose {@link SDCPNInput} — extension fields
   * (`colorId`, `lambdaCode`, arc `type`/`weight`, the `types` /
   * `parameters` / `differentialEquations` arrays, ...) may be omitted and are
   * filled with plain-net defaults via {@link normalizeSDCPN}. A complete
   * {@link SDCPN} is a valid input too.
   */
  initial: SDCPNInput;
  capabilities?: PetrinautHandleCapabilities;
  /**
   * How many changes the handle keeps. The oldest is dropped once there are
   * more. With `0` it keeps none, and has no `log`.
   * @default 50
   */
  historyLimit?: number;
};

/**
 * A handle on a net held in memory as plain JSON. It serves tests, stories,
 * examples, and a host that stores the net itself: subscribe to it, and save
 * `event.next`.
 */
export const createJsonDocHandle = ({
  id,
  initial,
  capabilities,
  historyLimit = 50,
}: CreateJsonDocHandleOptions): PetrinautDocHandle => {
  const subscribers = new Set<(event: DocChangeEvent) => void>();
  const newChange = (details?: ChangeDetails): NetChange => ({
    ...details,
    id: generatePetrinautId(),
    time: Date.now(),
  });

  let net = normalizeSDCPN(initial);
  let latest = newChange();
  const changes = createReadableStore<readonly NetChange[]>([latest]);
  /** The net each change kept made. They share what the change left alone. */
  const nets = new Map<string, SDCPN>([[latest.id, net]]);

  return {
    id: id === undefined ? generatePetrinautId() : toPetrinautId(id),
    capabilities,
    doc: () => net,
    version: () => [latest.id],
    apply: (patches, details) => {
      if (capabilities?.readonly || patches.length === 0) {
        return null;
      }
      const change = newChange(details);
      net = applyPatches(net, patches);
      latest = change;
      if (historyLimit > 0) {
        nets.set(change.id, net);
        // The net the handle started on is kept beside the changes to it.
        const kept = [...changes.get(), change].slice(-(historyLimit + 1));
        for (const { id: dropped } of changes.get().slice(0, -historyLimit)) {
          nets.delete(dropped);
        }
        changes.set(kept);
      }
      const event: DocChangeEvent = {
        source: "local",
        changes: [change],
        patches,
        next: net,
      };
      for (const subscriber of subscribers) {
        subscriber(event);
      }
      return change;
    },
    subscribe: (listener) => {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    ...(historyLimit > 0 && {
      log: {
        changes,
        at: ([changeId, ...others]) =>
          changeId === undefined || others.length > 0
            ? undefined
            : nets.get(changeId),
      },
    }),
  };
};
