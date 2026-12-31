/**
 * @layerRoot core.instance
 * @role The live document instance a host creates: its handle, mutations, commands, undo and history, under the rules the host sets
 */

import {
  createPetrinautActions,
  type MutationHelperFunctions,
} from "../actions/actions";
import {
  type CommandHelperFunctions,
  createPetrinautCommands,
} from "../actions/commands";
import {
  createImportStore,
  resolvedLibraries,
  type ImportStates,
  type ResolveImport,
} from "../composition/imports";
import {
  resolvePetrinautHandleCapabilities,
  sanitizeSDCPNForExtensions,
  stripDisabledExtensionData,
} from "../extensions/extensions";
import { editNet } from "../patches";
import { createHistory, type PetrinautHistory } from "./history";
import {
  commandRefusal,
  composesOnly,
  enforceHostRules,
  enforceHostRulesOnCommands,
  mutationRefusal,
  type PetrinautRules,
} from "./host-rules";

import type {
  PetrinautExtensionSettings,
  ResolvedPetrinautHandleCapabilities,
} from "../extensions/extensions";
import type { ChangeAuthor, PetrinautDocHandle } from "../handle";
import type { ReadableStore } from "../store";
import type { SDCPN } from "../types/sdcpn";

export type PetrinautMutations = MutationHelperFunctions;
export type PetrinautCommands = CommandHelperFunctions;

/** The ways to edit the net. */
export type PetrinautEdits = {
  /** Atomic, schema-driven mutations. */
  readonly mutations: PetrinautMutations;
  /** Composite host operations (clipboard paste, auto-layout, ...). */
  readonly commands: PetrinautCommands;
};

/**
 * The live document instance. Owns the handle, mutations, commands, and
 * undo.
 *
 * Mutations and commands are namespaced:
 *
 * - `instance.mutations`: atomic, schema-driven operations keyed by
 *   `mutationActionInputSchemas`. This is the AI-safe surface; the AI tool
 *   bundle is derived from these schemas.
 * - `instance.commands`: composite host operations (clipboard paste,
 *   auto-layout). Only the subset registered in `aiCommandActionInputSchemas`
 *   is exposed to the AI.
 *
 * There is no top-level `mutate` escape hatch: every write must flow
 * through a typed helper so it is schema-validated.
 *
 * **Simulation does not live here.** A simulation runs against a frozen SDCPN
 * snapshot and has no need for the live document. To run one, give a
 * simulator, such as the one `createJsFixedStepSimulator` builds, a request
 * whose `sdcpn` is `instance.handle.doc()` (or any other SDCPN value) and
 * start what it offers. The host owns the simulation's lifecycle.
 */
export type Petrinaut = PetrinautEdits & {
  readonly handle: PetrinautDocHandle;

  /**
   * The net of the handle, without the data of the extensions that are off.
   * What is left out here stays in the handle.
   */
  readonly definition: ReadableStore<SDCPN>;

  readonly capabilities: ResolvedPetrinautHandleCapabilities;

  readonly extensions: PetrinautExtensionSettings;

  /**
   * The same edits, made by `author` instead of the `author` the instance was
   * created with: an assistant signs its own. One undo history holds both.
   */
  editsBy(this: void, author: ChangeAuthor): PetrinautEdits;

  /** Undo, redo and the versions of the net. `null` on a read-only instance. */
  readonly history: PetrinautHistory | null;

  readonly readonly: boolean;

  /**
   * The state of each import of the document, and of each library the host
   * offers, by its id: resolving, resolved with its library, or failed with
   * the reason. Read it as it stands: nothing else here waits for a library.
   */
  readonly imports: ReadableStore<ImportStates>;

  /** The ids of the libraries the host offers to place components from. */
  readonly libraries: readonly string[];

  /**
   * The rules the host set. Nothing reads into them: `composesOnly`, and
   * `mutationRefusal` and `commandRefusal` below, say what they mean.
   */
  readonly rules: PetrinautRules;

  /**
   * Why the host's rules refuse a mutation, as a sentence a user can read,
   * or `null` when they allow it. `mutations` throw the same sentence.
   */
  mutationRefusal(
    this: void,
    name: keyof PetrinautMutations,
    input: unknown,
  ): string | null;
  /** The same for a command: `commands` throw the same sentence. */
  commandRefusal(
    this: void,
    name: keyof PetrinautCommands,
    input: unknown,
  ): string | null;

  dispose(this: void): void;
};

export type CreatePetrinautConfig = {
  document: PetrinautDocHandle;
  readonly?: boolean;
  /**
   * Who edits the net here. It is kept with each change, for whoever reads
   * the changes later. Left out, the changes name nobody.
   */
  author?: ChangeAuthor;
  /**
   * Resolves an import of the document to its library. Called once per
   * import, when the instance is created and when an import joins the
   * document. Without it, every import fails to resolve.
   */
  resolveImport?: ResolveImport;
  /**
   * The ids of the libraries on offer: each is resolved through
   * `resolveImport` whether a document imports it yet or not.
   */
  libraries?: readonly string[];
  /**
   * What the host lets the instance do: everything, when left out.
   * `{ edit: "compose" }` keeps it to composing the components of
   * `libraries`: placing instances of them in the root net, wiring ports
   * with fusions, and arranging the canvas. Every other mutation throws,
   * and so does a paste.
   */
  rules?: PetrinautRules;
};

function createDefinitionStore(
  handle: PetrinautDocHandle,
  extensions: PetrinautExtensionSettings,
): { store: ReadableStore<SDCPN>; dispose: () => void } {
  const listeners = new Set<(value: SDCPN) => void>();
  let latestSource: SDCPN | undefined;
  let latestSanitized: SDCPN | undefined;
  let unsubscribe: (() => void) | undefined;
  let disposed = false;

  const read = (): SDCPN => {
    const source = handle.doc();
    if (latestSource !== source || latestSanitized === undefined) {
      latestSource = source;
      latestSanitized = sanitizeSDCPNForExtensions(source, extensions);
    }
    return latestSanitized;
  };

  const observeHandle = () => {
    if (unsubscribe !== undefined || disposed) {
      return;
    }
    // Read again rather than taken from the event: a subscriber before this
    // one may have changed the net in answer to it.
    unsubscribe = handle.subscribe(() => {
      const net = read();
      for (const listener of listeners) {
        listener(net);
      }
    });
  };

  return {
    store: {
      get: read,
      subscribe(listener) {
        if (disposed) {
          return () => {};
        }
        listeners.add(listener);
        observeHandle();
        return () => {
          listeners.delete(listener);
          if (listeners.size === 0) {
            unsubscribe?.();
            unsubscribe = undefined;
          }
        };
      },
    },
    dispose: () => {
      disposed = true;
      unsubscribe?.();
      unsubscribe = undefined;
      listeners.clear();
    },
  };
}

export function createPetrinaut(config: CreatePetrinautConfig): Petrinaut {
  const {
    document: handle,
    readonly = false,
    author,
    resolveImport,
    libraries = [],
    rules = {},
  } = config;
  const handleCapabilities = resolvePetrinautHandleCapabilities(
    handle.capabilities,
  );
  const capabilities: ResolvedPetrinautHandleCapabilities = {
    ...handleCapabilities,
    readonly: readonly || handleCapabilities.readonly,
  };

  const definitionResource = createDefinitionStore(
    handle,
    capabilities.extensions,
  );
  const definition = definitionResource.store;
  const importsResource = createImportStore({
    definition,
    resolveImport,
    offered: libraries,
  });
  const imports = importsResource.store;
  const disposers: Array<() => void> = [
    importsResource.dispose,
    definitionResource.dispose,
  ];

  const { history, write } = createHistory({
    handle,
    shownAs: (net) => sanitizeSDCPNForExtensions(net, capabilities.extensions),
    author,
    // An instance that only composes could not make an older change itself.
    sinceNow: composesOnly(rules),
  });

  const editsBy = (editor: ChangeAuthor | undefined): PetrinautEdits => {
    const mutate = (fn: (draft: SDCPN) => void, action: string) => {
      if (capabilities.readonly) {
        return;
      }
      const shown = definition.get();
      const patches = editNet(shown, (draft) => {
        fn(draft);
        // With every extension on, this still removes the code an edit left
        // on a transition that can have none.
        stripDisabledExtensionData(draft, capabilities.extensions);
      });
      write(patches, shown, { author: editor, action });
    };

    return {
      mutations: enforceHostRules(
        createPetrinautActions(mutate, capabilities.extensions, {
          sanitizeAfterMutation: false,
          libraries: () => resolvedLibraries(imports.get()),
        }),
        rules,
        libraries,
      ),
      commands: enforceHostRulesOnCommands(
        createPetrinautCommands(
          mutate,
          () => definition.get(),
          capabilities.extensions,
        ),
        rules,
      ),
    };
  };

  return {
    handle,
    definition,
    capabilities,
    extensions: capabilities.extensions,
    ...editsBy(author),
    editsBy,
    history: capabilities.readonly ? null : history,
    readonly: capabilities.readonly,
    imports,
    libraries,
    rules,
    mutationRefusal: (name, input) =>
      mutationRefusal(rules, libraries, name, input),
    commandRefusal: (name, input) => commandRefusal(rules, name, input),
    dispose() {
      for (const dispose of disposers) {
        dispose();
      }
      disposers.length = 0;
    },
  };
}
