---
description: "Review guidance for Petrinaut changes"
applyTo: "libs/@hashintel/petrinaut/**,libs/@hashintel/petrinaut-core/**,libs/@local/petrinaut-optimizer-core/**,apps/petrinaut-website/**,apps/petrinaut-docs/**"
excludeAgent: "cloud-agent"
---

# Petrinaut Review Rules

Petrinaut is a React 19 editor (`petrinaut`) on a headless engine (`petrinaut-core`), styled with Panda CSS. The Next.js, MUI and GraphQL notes of the TypeScript rules do not apply here.

Before reviewing, read `libs/@hashintel/petrinaut/AGENTS.md` and the guide (`README.md` or `*.mdx`) in the nearest folder above each changed file. A guide's "Rules" section names the rule, its reason and the test that holds it. Flag a change that breaks such a rule, and name the guide.

## Already checked by CI: do not comment

- Imports that cross layers: `rules` in `apps/petrinaut-docs/archinaut.config.ts`, run by `lint:arch-docs`.
- Imports of `@local/*` from `petrinaut`, of `petrinaut` from `petrinaut-core`, and browser globals in `petrinaut-core`: oxlint.
- Code the React Compiler refuses: oxlint and the build.
- Exports of `ui/plugin.ts` missing from the "Exports" section of `reference.mdx`: `reference.test.ts`.
- User guide pages without a summary or a content entry: `ai.test.ts` and `petrinaut-docs-content.test.ts`.

## Where code belongs

- **What only one plugin needs stays in that plugin.** Flag a widget, prop, offset or option in the editor or in `petrinaut-core` that only one plugin uses. Suggest a general extension point, or code inside the plugin.
- **The plugin contract has no hidden options.** Flag behaviour that only plugins inside the package can switch on. A built-in plugin takes the plugin API from `ui/plugin.ts` and imports nothing of the plugin runtime.
- **What only one host needs is a plugin**, not a prop or a branch in the editor.
- **A new UI file goes where the table in `src/ui/ui-layer.mdx` puts it.**
- **A new folder with a responsibility of its own declares a layer**, with `@layerRoot` and `@role` or README frontmatter. A plain subfolder does not. A new, renamed or newly documented block also changes its row in `apps/petrinaut-docs/content/building-blocks.mdx`.

## Lifecycles

- **What a plugin starts ends with the plugin and with the net.** Trace each effect a plugin can leave in the editor (a highlight, a subscription, a borrowed camera or view) through four events: the plugin is switched off, its hook throws, the host switches the document, the host toggles `readonly`. Flag one that survives a stop of the plugin or a switch of the document. Also flag a saved callback that starts the effect again after cleanup.
- **A `readonly` toggle makes a new core instance for the same document.** Flag state of the document or the view that is keyed to the instance and is lost on that toggle.

## React

- Flag `useMemo`, `useCallback` or `memo` without a comment that says what the React Compiler cannot cover.
- Flag `use(EditorContext)` and other reads of a whole context where a selector hook exists, such as `useEditorState` or `useUserSettings`. The reader renders on every change.
- Flag a value that changes on each playback frame, pan, drag or edit and reaches React state or a context. It belongs in a store.

## Collateral

- A change in behaviour that a user sees updates `libs/@hashintel/petrinaut/docs/` in the same PR. The in-app assistant reads those pages.
- A change to the plugin API also updates the tables of `src/ui/plugins/reference.mdx`. The test checks only the names of exports.
- A change that consumers of `petrinaut` or `petrinaut-core` notice has one `patch` changeset per affected package, never `minor`. A pure refactor, and a change only to `@apps/*` or `@local/*`, has none.
- `petrinaut-optimizer-core` must load under Pyodide: flag threads, subprocesses, file or network access, and imports of `pyodide`, `pydantic` or OpenTelemetry.
