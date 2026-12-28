import { describe, expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { memoryLocalStorage } from "../local-storage-demo/documents/automerge/testing/memory-storage";
import { emptySDCPN } from "../shared/empty-sdcpn";
import { netsNotImported, netsWaiting } from "./import-offer";
import { recordAnswer } from "./left-nets";
import { storedNetsKey } from "./read-stored-nets";

const [queueing, warehouse, clinic] = [
  toPetrinautId("queueing"),
  toPetrinautId("warehouse"),
  toPetrinautId("clinic"),
];

/** A browser that saved three nets and one entry that cannot be read. */
const browser = (): Storage => {
  const storage = memoryLocalStorage();
  storage.setItem(
    storedNetsKey,
    JSON.stringify({
      ...Object.fromEntries(
        [queueing, warehouse, clinic].map((id) => [
          id,
          {
            id,
            title: id,
            sdcpn: emptySDCPN,
            lastUpdated: new Date(0).toISOString(),
          },
        ]),
      ),
      damaged: 42,
    }),
  );
  return storage;
};

const idsOf = (offer: { nets: readonly { id: string }[] }) =>
  offer.nets.map((net) => net.id);

describe("the saved nets a visitor can import", () => {
  test("are every saved net while their library lists none", () => {
    const offer = netsNotImported(browser(), new Set());

    expect(idsOf(offer)).toStrictEqual([queueing, warehouse, clinic]);
    expect(offer.unreadable).toStrictEqual([{ key: "damaged", title: null }]);
  });

  test("leave out the nets their library lists", () => {
    expect(
      idsOf(netsNotImported(browser(), new Set([warehouse]))),
    ).toStrictEqual([queueing, clinic]);
  });

  test("still hold the nets they chose to leave", () => {
    const storage = browser();
    recordAnswer(storage, { left: [clinic], imported: [] });

    expect(idsOf(netsNotImported(storage, new Set()))).toStrictEqual([
      queueing,
      warehouse,
      clinic,
    ]);
  });
});

describe("the saved nets a visitor has not answered about", () => {
  test("leave out the nets they chose to leave and the nets their library lists", () => {
    const storage = browser();
    recordAnswer(storage, { left: [clinic], imported: [] });

    const offer = netsWaiting(storage, new Set([warehouse]));

    expect(idsOf(offer)).toStrictEqual([queueing]);
    expect(offer.unreadable).toStrictEqual([{ key: "damaged", title: null }]);
  });

  test("are none once every saved net is imported or left", () => {
    const storage = browser();
    recordAnswer(storage, { left: [queueing, clinic], imported: [] });

    expect(idsOf(netsWaiting(storage, new Set([warehouse])))).toStrictEqual([]);
  });
});
