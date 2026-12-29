import { createContext } from "react";

import type { PetrinautHistory } from "@hashintel/petrinaut-core";

/**
 * Undo, redo and the versions of the net, from the Core instance. `null` in a
 * read-only editor.
 *
 * Every edit adds a change. What changes with one is held in stores, so
 * reading this context re-renders nothing: a reader that only acts calls
 * `undo` or `redo`, and the one that lists the changes subscribes to
 * `changes` while it shows them.
 */
export const UndoRedoContext = createContext<PetrinautHistory | null>(null);
