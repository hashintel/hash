---
layer: react.lsp
role: Exposes the language service of the Core instance to the editor as React context
---

The language client block publishes the language service of the Core
instance as a context. It checks nothing and starts nothing itself:
[the instance](doc:core.instance/language-service) owns the language server
and tells it of the document, the [language worker](layer:core.lsp.worker)
checks, and [Monaco](doc:ui.monaco/monaco) draws the result in the code
editor.

## Interface

| File                                 | What a caller takes from it                                                                                            |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `provider.tsx`                       | `LanguageClientProvider`, the first provider `PetrinautRuntimeProvider` mounts. It takes the instance's `language`.    |
| `context.ts`                         | `LanguageClientContext`: the diagnostics the worker last pushed, the net analysis, the requests and the session calls. |
| `use-lsp-session.ts`                 | `useLspSession`, which keeps a temporary session of the worker for the life of a component.                            |
| `language-server-failure-notice.tsx` | `LanguageServerFailureNotice`, which `PetrinautRuntimeProvider` mounts under the notifications.                        |

A story that mounts no editor has no instance. `LanguageClientStoryProvider`
in `language-client-story-provider.tsx` gives the net of the `SDCPNContext`
above it a language server of its own.

## Protocol

**The net that is checked.** The instance sends the worker the executable
net: the document with the components of its imports inlined. A port of an
imported component is a place only once the component is inlined, so code
that reads it type-checks against that net alone. The simulator and the
compiler take the same net, which `useExecutableDefinition` of
[the document block](layer:react.document) gives them. The first net goes
out as `initialize` and each later one as `sdcpn/didChange`.

**What has the worker follow the document.** The provider reads the
`diagnostics` store of the service, and the service follows the document
while that store has a subscriber. So the worker is told of the document's
changes for as long as the provider is mounted: once for a burst of edits,
when the document has been still for a moment. A tree without the provider,
such as the Preview, reads the default of the context, whose requests answer
without a worker: with an empty result, or with an error that says no client
is wired.

**The life of the worker.** The worker belongs to the instance. It starts
with the first message and ends when the instance is disposed. `Petrinaut`
holds its instance with `useLeased` of `../shared/lease.ts`, so the instance
in use is never a disposed one, under React's StrictMode too. A new instance
has a new worker: a switch of net makes one, and so does a change of
`readonly`, of the rules or of the libraries. `Petrinaut` reads
`lspWorkerFactory` when it mounts, so a factory written inline makes no new
instance.

**A worker that cannot start.** The service's `failure` store then holds the
reason. `LanguageServerFailureNotice` shows it as an error notification and
hands it to the host's error tracker, because the diagnostics stay empty and
would read as a document without errors.

**The life of a temporary session.** A session checks code that is in no
document yet, such as a metric in a drawer. `useLspSession` takes the
calls of one kind of session, the content and a content key:

| When                       | The hook calls                                                                  |
| -------------------------- | ------------------------------------------------------------------------------- |
| The component mounts       | `initialize`, with the content and a session id it generates, or the one given. |
| The content key changes    | `update`, with the latest content.                                              |
| The instance changes       | `update` on the new worker, which treats it as opening the session.             |
| A given session id changes | `kill` for the old id, then `initialize` for the new one.                       |
| The component unmounts     | `kill`.                                                                         |

The worker of a new instance knows no session. The calls of its service are
new functions, so the hook runs again and calls `update`, and that is the
first message the new worker receives for the session.

The content is sent when the key, the session id or the instance changes, and
not when the content object does. A caller that builds an equal content
object on every render would otherwise update the worker on every render,
and each publish of the worker's diagnostics renders that caller again.

[Language worker protocol](doc:core.lsp.worker/protocol) states the messages
behind these calls.

## Rules

- **A component that opens a session ends it.** The worker keeps a session,
  and publishes its diagnostics, until it is killed. `useLspSession` ties the
  calls to the mount, so a caller uses it and does not call
  `initialize` itself.
- **The content key names everything the session holds.** A part of the
  content that the key leaves out reaches the worker only with the next
  change of the key.

No test of the block holds these. The scenario form, the metric drawer and
the constraints of an experiment are the callers.
