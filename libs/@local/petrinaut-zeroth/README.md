# `@local/petrinaut-zeroth`

The local side of Petrinaut's Zeroth plugin: a CLI that runs on the user's
computer, and the contract the plugin and the CLI share. The plugin connects
to the CLI and sends it the open net after each change. The CLI answers with
the net as a Zeroth file, which the plugin shows.

```sh
yarn workspace @local/petrinaut-zeroth serve
yarn workspace @local/petrinaut-zeroth serve --allow-origin https://preview.example.org
```

The CLI runs from source and reads nets with `@hashintel/petrinaut-core`,
which has to be built first: `turbo run build --filter @hashintel/petrinaut-core`.

`serve` listens on `http://127.0.0.1:4930`, the one port the plugin knows.
The demo site and the local dev server may connect. `--allow-origin` adds a
page origin, such as a preview deployment.

## How the plugin reaches the CLI

A page served over HTTPS cannot call a loopback HTTP server in every browser.
Chromium asks the user for the local-network permission first, and WebKit
blocks the call as insecure content. So the plugin never calls the CLI
directly:

```text
Petrinaut page                    bridge window                  CLI
https://demo.petrinaut.org        http://127.0.0.1:4930/bridge   127.0.0.1:4930
      │  window.open ──────────────────▶│                          │
      │                                 │  GET /v1/hello ─────────▶│
      │◀──── postMessage(hello) ────────│◀──── hello ──────────────│
      │              every 2 s          │                          │
      │── postMessage(request) ────────▶│  POST /v1/compile ──────▶│
      │◀──── postMessage(response) ─────│◀──── the Zeroth file ────│
```

1. The plugin opens `/bridge?origin=<its own origin>` in a small window. A
   click has to start this, or the browser blocks the window.
2. The CLI serves the bridge page only to an allowed page origin.
3. The bridge page is on the CLI's own origin, so it calls `/v1/hello` freely.
   It posts the answer to the page that opened it, addressed to that origin
   alone, on every heartbeat.
4. The plugin listens only to its bridge window, on the bridge's origin.
5. The plugin posts a request to the bridge window, which posts it to the
   CLI as JSON and returns the answer under the request's id. The window
   relays only what the page that opened it posts.

The bridge window closes itself when the page that opened it is gone, and the
plugin closes it on disconnect. A CLI that stops is reported as unreachable,
and the window keeps trying until it is back.

## The net as a Zeroth file

`POST /v1/compile` takes the net as Petrinaut holds it and answers with a
Python program over Zeroth's `reactor.petri`, the net library of the `spn`
branch of `zeroth-research/reactor`. `src/compile/compile-net.ts` writes it.

| Petrinaut                                      | In the file                                             |
| ---------------------------------------------- | ------------------------------------------------------- |
| Place of plain tokens                          | `Place(initial, …)`                                     |
| Standard, read and inhibitor input arcs        | `Arc("consumption" / "enabling" / "inhibitor", weight)` |
| Output arc                                     | `Arc("production", weight)`                             |
| Timed transition with a constant rate          | `Transition(rate, …)`                                   |
| Rate of a constant times `input.<Place>.count` | `Transition(rate, scale=[place, …])`                    |
| Numeric parameter                              | A variable, which the rates name                        |

The starting marking and the parameter values are those of the net's first
scenario. Without one the places start empty and the parameters take their
defaults.

What has no form in the net library is left out of the file and listed with
its reason in `ZerothFile.issues`: coloured places, transitions that fire on
a condition, rates of any other shape, capacities, and components. In the
file, a place or a transition that is left out has a `# Not written:` comment
where it would stand, so a node drawn in the editor shows in the file before
it has a Zeroth form. A new transition fires on a condition until it is given
a rate, so it starts as such a comment. `src/compile/rate.ts` reads a rate from the form the core
lowers user code to, so it follows `const` bindings and arithmetic over
parameters.

## The contract

`src/protocol.ts` is the package's entry and the only file the plugin imports.
It holds the port, the routes, the message shapes and the parsers both sides
read untrusted data with. `ZerothHello.capabilities` names what the CLI can
do, and a request's `kind` is the capability that answers it; the plugin asks
only for a name the hello lists, so either side can ship first. `zerothProtocol` changes when a message or a route changes
meaning, and the plugin refuses a CLI on another number.

## What the server checks

- It binds to `127.0.0.1` only.
- `Host` has to name the loopback address, so a domain pointed at 127.0.0.1
  reaches nothing.
- No answer carries a CORS header: only the bridge window can read one.
- A post has to be JSON and, when the browser names its origin, to come from
  the bridge window. A page of another origin cannot post a net.
- A body over 8 MB is refused.

There is no pairing token. Any program on the computer can call the server,
which is acceptable while it only reads a net and writes text back.

## Layout

- `bin/petrinaut-zeroth.js` runs `src/cli.ts` through tsx; nothing is built.
- `src/serve.ts` is the `serve` command; `src/serve/` holds the server, the
  bridge page and the answer to each request.
- `src/compile/` writes a net as a Zeroth file.
- The plugin lives in `apps/petrinaut-website/src/main/app/plugins/zeroth/`.
