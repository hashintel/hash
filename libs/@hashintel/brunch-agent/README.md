# `@hashintel/brunch-agent`

Brunch's shared contracts, and its browser client. Each entry point serves one runtime; inside the package, code is grouped by feature.

| Entry                                      | Runtime                         | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Consumers                                            |
| ------------------------------------------ | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `@hashintel/brunch-agent`                  | browser and server, no React    | The contracts (below), and the voice contracts that browser and server share (`src/shared/`)                                                                                                                                                                                                                                                                                                                                                                                     | the Brunch agent app, the website, every entry below |
| `@hashintel/brunch-agent/client`           | browser, no React value imports | The browser runtime (`src/client/`). The entry exports the Flue adapter, the panel transport and its conversation tracker, conversation IDs, the client tool-name sets, the in-band browser-call runner (`createInBandBrowserCalls`), canonical speech selection, the OpenAI Realtime session and the Realtime bridge; the rest of `src/client/` (`requestFlueStop`, the rest of in-band browser calls, the Live bridge, the turn controller, mediation history) is not exported | `./ui`, the website                                  |
| `@hashintel/brunch-agent/ui`               | browser, React                  | Brunch's Petrinaut plugin (`brunchPlugin`), `BrunchProvider` with `BrunchAssistantContext`, `useBrunchAssistant`, the chat (`src/ui/chat/`, FE-1960's copy of Petrinaut's panel), the approval and draft cards, the Ledger tab and comments bar, words, the interview budget, the voice controls, and `temporary-editor-compat` (temporary, until Petrinaut's plugin API reports edit refusals)                                                                                  | the website                                          |
| `@hashintel/brunch-agent/server`           | server, web-standard            | Voice's handlers (`src/server/voice/`), each `(environment) => (Request) => Response`                                                                                                                                                                                                                                                                                                                                                                                            | the website's `api/voice/*` routes                   |
| `@hashintel/brunch-agent/interview-budget` | browser and server              | The interview allowance alone                                                                                                                                                                                                                                                                                                                                                                                                                                                    | code type-checked under `nodenext`                   |
| `@hashintel/brunch-agent/words`            | browser and server              | The custom-word spelling bounds alone                                                                                                                                                                                                                                                                                                                                                                                                                                            | code type-checked under `nodenext`                   |

`./ui` ships `panda.buildinfo.json` (`build:buildinfo`, `panda ship`), as `@hashintel/petrinaut` does: a host adds `@hashintel/brunch-agent/panda.buildinfo.json` to its Panda `include` so Brunch's `css()` utilities are generated in its own stylesheet. A host mounts Brunch with `BrunchProvider` around the editor, passing it a session with the actor key and the chat endpoint, inside Petrinaut's `ErrorTrackerContext`, and lists `brunchPlugin` in `<Petrinaut plugins>`. The provider supplies `BrunchAssistantContext` and runs the session. Voice's preview clips are served by the host at `/voice-previews/v1`.

## Import rules

`.oxlintrc.json` enforces these with `no-restricted-imports`, so `lint:eslint` fails on a crossing:

- `.` imports none of `./client`, `./ui` or `./server`, and no React or Petrinaut UI (`react`, `react-dom`, `@ai-sdk/react`, `@hashintel/ds-*`, and the other UI-only packages), so the server's built output carries none;
- `./client` imports the contracts root by package name, its own entry, and `src/shared/` by relative path, and no React or Petrinaut UI by value. Type-only imports (`import type`) from `./ui/chat` by relative path are the one allowed exception: the runtime names the chat's message, transport and composer types, which FE-1960's copy defines. It never imports `./ui` or `./server` by package name;
- `./ui` imports `./client` and `.`, not `./server`;
- the chat's components (`src/ui/chat/thread.tsx`, `src/ui/chat/composer.tsx` and their folders, and `src/ui/chat/prompt-chips.tsx`) read only assistant-ui's state, Brunch's extras and their props, so a story can mount them without the editor. Every relative import that leaves their own folders (`thread/`, `composer/` and the three files named above) is refused, whatever extension it is spelled with, except four: the runtime provider (`src/ui/conversation-runtime`), the reply component (`ai-assistant-panel/ai-assistant-contents/shared/model-markdown`, while it stays in the panel's folder), `src/ui/words/conversation-words`, and types from `./client` (`src/client.ts` or below; a value import from there is refused). By package name they import no `ai`, `@ai-sdk/*`, `@flue/*`, `@hashintel/petrinaut`, `@local/*`, `@hashintel/brunch-agent/ui`, `/server` or `/client-tools`, and only types from `@hashintel/brunch-agent/client`. A relative import that has a `..` after any other segment, `./` included (`./thread/../../conversation/…`), is refused outright, so the exceptions above can't be reached by climbing back out of an allowed folder; oxlint drops a regex with a lookahead, so that pattern spells out a segment that isn't `..`. Any import with an empty segment (`//`) is refused too, since that pattern doesn't see past one. These rules stop a component from importing outside its folders by any ordinary spelling; they aren't a proof against a path written to defeat them. oxlint stops at the first pattern whose negation matches an import, so the `//` pattern, the `..` pattern and then the relative pattern come last in each of the two overrides (one per folder depth);
- `./server` imports `src/shared/` and `src/petrinaut/interview-budget-levels.ts` by relative path, never `./client` or `./ui`, and nothing that touches the browser. Its relative imports keep their `.js` extensions, because the website type-checks its routes, and so this source, under `nodenext`.

Tests are exempt. `src/shared/` holds the voice code that browser and server share. The root entry exports only part of it (`voice-settings`); the rest is internal, so `./client` and `./server` reach it by relative path, and `./server` re-exports the voice diagnostics and mediation contracts from it. `./client` and `./ui` reach the other contracts by the package's own name, `@hashintel/brunch-agent`, which the build keeps external so every entry shares the root entry's output. `./server` cannot, because the website type-checks it under `nodenext` and the root entry's relative imports carry no extensions, so it reaches the interview-budget levels by relative path; that file reads the allowance through `@hashintel/brunch-agent/interview-budget`, which is safe under `nodenext`.

## Names the chat's tests select by

The chat's accessible names and data attributes are set by Brunch's own components, except the few the table says assistant-ui's primitives set, and suites in four packages find the chat by them. Renaming one breaks those suites, so change it here and in every suite listed together. "Library" is this package's tests under `src/`; the others are `tests/petrinaut-brunch-integration` ("integration"), `apps/petrinaut-website` ("website") and `apps/brunch-agent/test` ("Brunch agent").

The first table covers the thread, the composer, and the panel's shell and transcript around them: the header, the tabs, the prompt chips, the work fold, the reasoning fold and the tool list. The second covers the approval card's buttons. Other tool cards, the answer dock, the Ledger tab's contents, the Voice controls and the interview budget are their own components with their own suites, and neither table lists their names.

| Selector                                                                                                                                  | Set by                                                                                                                                                                                            | Selected by                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| textbox "Message AI assistant"                                                                                                            | `src/ui/chat/composer/text-field.tsx`                                                                                                                                                             | library, integration, website, Brunch agent       |
| button "Send message"                                                                                                                     | `src/ui/chat/composer.tsx`                                                                                                                                                                        | library, integration                              |
| button "Stop AI response", with `data-stop` and `data-pending`                                                                            | `src/ui/chat/composer.tsx`                                                                                                                                                                        | library, integration, Brunch agent                |
| text "Describe your process, or ask about the current model."                                                                             | `src/ui/chat/thread.tsx`                                                                                                                                                                          | library                                           |
| `[data-testid="ai-transcript"]`                                                                                                           | `src/ui/chat/thread.tsx`                                                                                                                                                                          | library                                           |
| `[data-aui-thread-root]` on the chat tab's container around the transcript and composer; `[data-message-id]` on each message | assistant-ui's `ThreadPrimitive.Root` and `MessagePrimitive.Root`, in `src/ui/chat/ai-assistant-panel/ai-assistant-contents.tsx` and `src/ui/chat/thread/thread-messages.tsx` | library                                           |
| button "Scroll to latest"                                                                                                                 | `src/ui/chat/thread.tsx`                                                                                                                                                                          | library                                           |
| `[data-role="user"]`, `[data-role="assistant"]`                                                                                           | `src/ui/chat/thread/thread-messages.tsx`                                                                                                                                                          | library, integration                              |
| note with `data-role="system"`                                                                                                            | `src/ui/chat/thread/thread-messages.tsx`                                                                                                                                                          | library                                           |
| `[data-user-bubble]`; `[data-status]` on each of its text parts                                                                           | `src/ui/chat/thread/thread-messages.tsx`; `data-status` by assistant-ui's `MessagePartPrimitive.Text`                                                                                             | library                                           |
| img "Sent using voice"                                                                                                                    | `src/ui/chat/thread/sent-using-voice-mark.tsx`                                                                                                                                                    | library                                           |
| `[data-answer="brunch"]`, with `data-streaming` and `data-active`                                                                         | `src/ui/chat/thread/thread-messages.tsx`                                                                                                                                                          | library                                           |
| `[data-answer-actions]`, with `data-latest-answer` | assistant-ui's `ActionBarPrimitive.Root`, with the attributes from `src/ui/chat/thread/thread-messages.tsx` | library |
| button "Copy answer", then "Answer copied"                                                                                                | `src/ui/chat/thread/thread-messages.tsx`                                                                                                                                                          | library                                           |
| button "Retry answer" | assistant-ui's `ActionBarPrimitive.Reload` over the design system's button, in `src/ui/chat/thread/thread-messages.tsx` | library |
| text "Response stopped"                                                                                                                   | `src/ui/chat/thread/thread-messages.tsx`                                                                                                                                                          | library, integration                              |
| text "No reply received"                                                                                                                  | `src/ui/chat/thread/thread-messages.tsx`                                                                                                                                                          | library, integration, Brunch agent                |
| alert "Response failed"                                                                                                                   | `src/ui/chat/thread/thread-messages.tsx`; the `alert` role by assistant-ui's `ErrorPrimitive.Root`                                                                                                | library                                           |
| `[data-work-status="pending"]` holding a `status` ("Working…" by default) while a reply runs with nothing it shows running: before its first part, and under its answer | `src/ui/chat/thread/work-status.tsx`, drawn by `src/ui/chat/thread/thread-messages.tsx` | library |
| button "New conversation"; alert "AI assistant error"                                                                                     | `src/ui/chat/ai-assistant-panel/ai-assistant-contents.tsx`                                                                                                                                        | library; the alert also integration, Brunch agent |
| the composer's shell, `div[data-review]` while a host's tab (Ledger) shows                                                                | `src/ui/chat/ai-assistant-panel/ai-assistant-contents.tsx`                                                                                                                                        | Brunch agent                                      |
| tabs "Chat" and "Ledger"                                                                                                                  | names: `src/ui/use-brunch-assistant.tsx`; tabs, with `data-style-variant`, `data-mark` and `data-attention`: `src/ui/chat/ai-assistant-panel/ai-assistant-contents/horizontal-tabs-container.tsx` | library, website ("Ledger"), Brunch agent         |
| `[data-prompt-chips]`, with `data-wrap`, holding a button for each chip, named by its label; button "Dismiss quick actions" | `src/ui/chat/prompt-chips.tsx`; each chip is assistant-ui's `SuggestionPrimitive.Trigger` over the design system's chip, its label `SuggestionPrimitive.Title` | library |
| `[data-testid="brunch-response-status"]`                                                                                                  | `src/ui/chat/ai-assistant-panel/ai-assistant-contents/brunch-response-status.tsx`                                                                                                                 | library                                           |
| `[data-streamed-word]`                                                                                                                    | `src/ui/chat/ai-assistant-panel/ai-assistant-contents/streaming-words.tsx`                                                                                                                        | library                                           |
| `[data-answer="voice-reply"]`                                                                                                             | `src/ui/chat/ai-assistant-panel/ai-assistant-contents/brunch-transcript.tsx`                                                                                                                      | library                                           |
| button "Activity" ("Activity · Ns" when timed), "Working…" or the running call's title, "Approval required" or "Stopped"; `[data-work-status]`; `[data-work-details]` | `src/ui/chat/thread/work.tsx` | library, integration |
| button "Used N tools", "Stopped after N tools" or "Running tools" | `src/ui/chat/thread/work.tsx` | library, integration, Brunch agent |
| `[data-tool-status]`, with `data-tone`; `[data-testid="tool-detail"]` | `src/ui/chat/ai-assistant-panel/ai-assistant-contents/tool-call-row.tsx` | library, integration, Brunch agent |
| text "Running…" | `src/ui/chat/ai-assistant-panel/ai-assistant-contents/tool-call-words.ts` | library |
| `[data-tool-call-id]` | `src/ui/chat/ai-assistant-panel/interactive-tools/toolkit.tsx` | library |
| button "Thinking" or "Thought for Ns"; label "Reasoning time Ns" | `src/ui/chat/thread/work.tsx` | library |

| Selector                                | Set by                                      | Selected by                        |
| --------------------------------------- | ------------------------------------------- | ---------------------------------- |
| buttons "Allow", "Always allow", "Deny" | `src/ui/tools/brunch-mutation-approval.tsx` | library, integration, Brunch agent |

## The component sandbox

The chat's components can be opened in a browser without the editor, the agent or any server, through [Aesop](https://github.com/lunelson/aesop), a Vite workbench for React stories. From the repository root:

```sh
turbo run dev --filter @hashintel/brunch-agent
```

Turbo first builds this package's workspace dependencies, whose built output the sandbox imports (the design system's components and preset, Petrinaut's stylesheet and Panda preset), then serves the stories at `http://localhost:61001`. `PORT` moves it. In a worktree slot, run it through portless so it gets its own URL:

```sh
portless run --name brunch-sandbox turbo run dev --filter @hashintel/brunch-agent
```

The sandbox's setup is in `.aesop/`:

- `config.mjs` finds every `src/**/*.stories.tsx`;
- `vite.config.ts` applies the build's React Compiler settings and the `@dev/source` condition, and runs this package's `panda.config.ts` as a PostCSS step, so Brunch's `css()` styles are generated as they would be in a host;
- `components.tsx` wraps every story in `.petrinaut-root` with the theme Aesop selects, gives the design system's overlays (tooltips, menus) a place inside the themed element through `PortalContainerContext`, as Petrinaut's editor does, and loads Petrinaut's stylesheet, which carries the design system's component recipes.

A story sits beside the component it shows, as `<component>.stories.tsx`, and renders the real components inside `ConversationRuntimeProvider`. `src/ui/chat/thread.stories.tsx` is the pattern: one `Chat` component mounts `Thread` over `Composer` in one container under assistant-ui's `ThreadPrimitive.Root`, as the panel's chat tab does, for every story in the file, and each story hands it a source. Every named export of a stories file is a story, so the mount and the sources stay unexported.

A conversation at rest uses a fixed source, made once at module level with `fixedSource` from `src/ui/conversation-runtime/testing/fixed-source.ts`: a `ConversationView` that never changes, and actions logged with Aesop's `action()`. The views are literals of the view contract in `src/ui/conversation-runtime/testing/fixed-views.ts` (an empty thread, a long conversation, a finished reply, a stopped reply, a failed turn and a turn with no reply). A new ending or history is a new view there, written as a source would publish it (a stopped reply is an assistant message whose status is `incomplete` with `cancelled`, not a finished one with a note added), and a new export beside the others.

A conversation that moves is a script, played by `createScriptedSource` from `src/ui/conversation-runtime/testing/scripted-source.ts`. A script is data: an `initial` view, `steps` that each publish a view `after` some milliseconds, and branches `on` `send`, `stop` or `respondToApproval` that receive the action's payload with the view on screen and the steps still pending, and return the steps that replace them. `typeOut` turns a text into one step per word. The source refuses a send while the view runs, keeps the object of every message and call entry a step leaves unchanged, and plays only while subscribed, so a remount resumes it and nothing runs after its story unmounts. The scripts are in `src/ui/conversation-runtime/testing/scripted-conversations.ts` (a send and its reply, a Stop part-way, another page's turn, and an answer whose closing Ledger commit runs in the same step or the next). A scripted story makes its source once per mount, so each visit plays from the start, and counts the sends its script takes up as `Thread`'s `sendCount`, as the panel counts its person's sends, so the thread goes to the end on each one while the script's own steps leave a reader who scrolled up where they are:

```tsx
const Played = ({ script }: { readonly script: ScriptedConversation }) => {
  const [sendCount, setSendCount] = useState(0);
  const [source] = useState(() => {
    const send = script.on?.send;
    return createScriptedSource({
      ...script,
      on:
        send === undefined
          ? script.on
          : {
              ...script.on,
              send: (message, moment) => {
                const steps = send(message, moment);
                if (steps !== undefined) setSendCount((count) => count + 1);
                return steps;
              },
            },
      log: actions,
    });
  });
  return <Chat source={source} sendCount={sendCount} />;
};

export const SendAndReply: Story = () => <Played script={sendAndReply} />;
```

There is no approval story: Brunch has no approval card that renders without the editor yet, and the sandbox doesn't stand one in. `scripted-source.test.tsx` checks the approval branch through the provider with a test card instead.

Stories and fixtures make no requests and replace no component. They aren't exported or built into `dist`, but Panda scans every file under `src/ui/`, so a story lays itself out with inline `style` rather than `css()`, and a fixture uses no `css()`, whose classes would reach `panda.buildinfo.json`.

In the dark theme, text coloured by an alias token (the composer's typed text, `neutral.fg.body`) keeps its light value, because the design system's scoped preset resolves aliases on `.petrinaut-root`. That is the preset's to fix; the sandbox doesn't override it.

## The contracts

What the Brunch agent app (`apps/brunch-agent`) and the Petrinaut website (`apps/petrinaut-website`) must agree on: Brunch's named constants, conversation identity, the browser-tool envelope, the browser-call protocol and the tools the browser executes, message metadata, the Petrinaut tool contracts, net element identity, contextual user messages with their submission context, the interview allowance and custom-word spellings, and the Ledger with its projection. They never import the Flue runtime.

Code belongs in the contracts when the server and the browser must agree on it: a contract between them, a derivation from conversation history that both compute, or how an element's ID is recognised. It belongs here even when only one side calls it today. Code only one side runs, with nothing to agree on, belongs in that side's entry or app. Types derive from their owner here rather than being restated in either app.

The agents themselves, their guidance, Flue tools and evaluations live in [`apps/brunch-agent`](../../../apps/brunch-agent/README.md). The Petrinaut agent's architecture, including the Ledger and the browser boundary, is in [`apps/brunch-agent/docs/petrinaut/ARCHITECTURE.md`](../../../apps/brunch-agent/docs/petrinaut/ARCHITECTURE.md).

```sh
turbo run test:unit --filter @hashintel/brunch-agent
```
