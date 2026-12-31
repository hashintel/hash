---
layer: website
role: Demo site and embed host for the Petrinaut editor
---

# Petrinaut Website

A website for demoing Petrinaut (libs/@hashintel/petrinaut).

A SPA with API functions for AI assistance, voice initialization, and JSON
oEmbed discovery.

## Quickstart

Run these commands from the repository root after installing the toolchains and dependencies in the [root setup guide](../../README.md#setup). On Windows, use Git Bash as described there.

```sh
cp apps/petrinaut-website/.env.example apps/petrinaut-website/.env.local
# Add OPENAI_API_KEY to apps/petrinaut-website/.env.local to use chat.

turbo run dev --filter=@apps/petrinaut-website
```

The dev server runs at [http://localhost:5173](http://localhost:5173). A plugin in `vite.config.ts` loads the API functions.

In production, the functions in the `api` folder are automatically deployed as
Vercel Functions.

## Local document URLs

`/local/<net id>` opens a net saved in this browser's local storage. The net id
is the document's Petrinaut id, so the URL needs no separate key. Opening another
net pushes its URL, and Back and Forward reopen the net each entry names. A net
the browser does not hold shows "Local document not found".

`/` redirects to the most recently edited net, saving an empty one for a new
visitor. `/new` saves an empty net and redirects to its URL. Both redirects
replace, so Back skips them, and both show an error page instead of redirecting
when the browser refuses the write. Empty nets stay saved when the visitor
switches away, so their URLs keep working.

Published `/examples/<slug>` pages offer **Make a local copy**, which saves an
editable copy and opens its local URL with the current view. The button, and
the same action on the notice that explains a blocked edit, come from the
`website.local-copy` plugin in `src/examples/local-copy-plugin.tsx`.
When the browser refuses the write, the top bar shows "Couldn't save" next to
the button.

Open tabs refresh their saved nets and stock-assistant messages when local
storage changes, and updates start from the latest persisted value so another
tab's documents survive.

## Choosing the assistant

With `VITE_BRUNCH_CHAT_ENDPOINT` configured, the editor gets two assistant plugins: **Petrinaut AI**, the stock assistant, and **Brunch**. Choose between them in **User settings → General → AI assistant**, or with **Use Petrinaut AI as the AI assistant** and **Use Brunch as the AI assistant** in the command palette (⌘K). Petrinaut saves that choice with its own settings. Until you choose, it shows the first assistant: Brunch when this browser saved Brunch under `petrinaut-website:assistant` before Petrinaut offered the choice, else the one `VITE_PETRINAUT_DEFAULT_ASSISTANT` names, `stock` by default. Without a configured endpoint, Petrinaut AI is the only assistant and there is nothing to choose.

Brunch's Labs controls apply while Brunch is the assistant. **Enable Voice** is saved under `petrinaut-website:voice-enabled` and defaults on; choosing an assistant leaves it as it is.

When Voice is enabled for Brunch, Labs also shows **Realtime mode**, off by default. Leave it off to use Live; turn it on to use Realtime. This choice is saved under `petrinaut-website:realtime-enabled` and applies to the next Voice session. Changing it does not interrupt active audio: end Voice and start it again to switch providers.

With Brunch as the assistant, Labs also shows **Interview length**, off by default, for choosing how many questions Brunch asks before wrapping up. The toggle and the chosen level are saved under `petrinaut-website:interview-budget-enabled` and `petrinaut-website:interview-budget`. See [Interview length](docs/interview-length.md).

With Petrinaut AI shown, the panel talks to `/api/chat` with the stock tool surface and keeps its messages in the local store. A request typed above a code editor or in an expression field goes to `/api/edit` whichever assistant is shown, since Petrinaut AI is the plugin that writes text. The endpoint answers with the text to write and keeps nothing, and the plugin asks it again with what the editor's check said of a text that fails, four times at most. Brunch then creates no Flue client, reads no history, checks no Voice and mounts no tools; its conversation lives in Flue history and is untouched. Choosing Brunch again restores it.

**User settings → Plugins** lists both: **Petrinaut AI**, the `website.petrinaut-ai` plugin in `src/main/app/plugins/petrinaut-ai/plugin.tsx`, and **Brunch**, the `website.brunch` plugin defined in `libs/@hashintel/brunch-agent/src/client/hosts/petrinaut/editor-api.ts` and registered by `src/client/ui/panel/editor-api-plugin.tsx` in the same package. Each renders its chat in the assistant panel while shown. Switching Brunch off there shows Petrinaut AI and closes Brunch's connections, even while Brunch is the chosen assistant. Brunch's cards read the open net, its experiments and the editor's navigation through its plugin `api`.

Voice is available only when Brunch is the assistant, the browser-local Voice preference is enabled, and the existing server capability check reports Voice available. Enabling the preference does not start microphone capture or a provider session.

With Brunch as the assistant, Labs also shows **Custom words**, off by default, for preferred spellings and pronunciation hints in Voice. See [Custom words](docs/custom-words.md).

## Snapshot links

**Share**, an icon in a local document's top bar, opens a dropdown with a self-contained
`/share#v1.br.<payload>` link. The payload is the net as compact canonical JSON,
Brotli-compressed (quality 11) and base64url-encoded, so nothing is uploaded. The
optional current view travels in the same query parameters as the other routes.
Example pages and snapshots offer no **Share**: their own URL is the link.
The button is the `website.share` plugin in `src/main/app/plugins/share/`. It
reads the net, its title and the view when the dropdown opens.

A worker does the compression and decompression and is terminated when it
finishes, is cancelled, or runs 30 seconds. Both directions cap the net at 2 MiB
and the fragment at 16,000 characters; a larger net can be downloaded as a file
from the same dropdown.

A snapshot holds the net as it was when shared: title, layout, code,
parameters, types, components, scenarios and metrics. Running simulations,
results, assistant conversations and preferences stay behind, and later edits
do not change a link already shared.

`/share` opens the snapshot read-only and saves nothing. **Make a local copy**,
from the same `website.local-copy` plugin as on example pages, saves it at its own
`/local/<net id>` URL with the current view and without the fragment. Sentry
events, transactions, spans and breadcrumbs have the fragment stripped before
sending.

## PET labeller outage

Open `/examples/pet-labeller-outage`, select **PET production cell** and start
the simulation. The line begins with 120 bottles on an 800-position table.
After 18 seconds the labeller stops. The filler adds 24,000 bottles/hour until
the table fills. Each missed pitch then increments `Missed`. After repair,
the labeller takes 32,000 bottles/hour until it clears the backlog.

Make a local copy to change `outage_seconds` (1–120 s) or `inflow_bph`
(21,600–24,000 bottles/hour). These are supported ranges, not input restrictions.
At 24,000 bottles/hour the labeller clears all 680 extra bottles in 306 seconds.
Use a fixed 10, 20 or 50 ms step. The first step loads the line. These times
are relative to that step and assume the default rate:

| Stop (s)      | Stock at repair | Missed pitches | Filler blocked (s) |
| ------------- | --------------- | -------------- | ------------------ |
| 60            | 520             | 0              | 0                  |
| 102           | 800             | 0              | 0                  |
| 120 (default) | 800             | 120            | 18                 |

This illustrative example accepts every bottle. It models neither rejects nor
optimisation. A bottle keeps its identity through the four queues. The table
shows inventory in fixed slots, not individual paths across the deck. The
discharge train advances in discrete steps so two simultaneous arrivals cannot
overlap. The wheels rotate between steps. With the default 10 ms step, Quick
mode shows 462.020 s: one loading step, 18 s running, 120 s stopped, 324 s
after repair and one final step to detect completion. The rates and geometry
are illustrative, not a validated machine specification.

Edit `scripts/generate-pet-labeller-outage.ts` and its `cell-scene.ts`, then run
`yarn workspace @apps/petrinaut-website examples:pet-labeller-outage` to rebuild
the checked-in model and `yarn workspace @apps/petrinaut-website examples:generate`
to refresh the runtime. The scene reuses the eight filler meshes under
`public/models/pet-bottling-line` and loads the remaining parts from
`public/models/pet-labeller-outage`. Keep filename case intact.

## PET weekly schedule

Open `/examples/pet-weekly-schedule` and start the simulation with **JS
adaptive**. It opens on **Factory** with the late-sugar scenario. One second on
the timeline is one hour from Monday 06:00. **Factory** draws the whole hall, and
its **Camera** menu turns to close-ups of filling, labelling, packing and pickup.
**Sugar and syrup** draws the sugar intake.

The net decides orders, stops, stock, the silo and tanker loads, and when each
truckload moves on. One load stands for 26 pallets. The hall, the infeed belt,
the guard rail, individual bottle paths and the way vehicles drive in are
illustrative. The tanker reverses in during the last half hour of its simulated
countdown and stops when the net puts it at the bay. Once it is empty, it drives
off during the last five minutes that the net keeps it there.

Every motion is a function of the net's own countdowns, so scrubbing shows the
same picture as playback. The dispatch countdown covers the last pallet's trip on
the cart, the lift, the lorry and its departure. The lorry is symbolic, because
26 pallets need a longer one.

A truckload draws 28 sample bottles. The last one of an order draws a few more, so
the wheels keep turning normally before they run out. The filler is already empty
for the last part of that truckload, about 13 minutes of running time in order 1,
while the net still counts it as running. It stays empty while the drink changes
and fills again when the net starts the next run. The sample bottles illustrate
load progress, not the filler's output. An order of a single truckload would make
the filler's lid jump at its end; no scenario has one.

The views and their cameras are part of
`src/examples/models/pet-weekly-schedule.json`. Some close-ups hide the frames
or the guard rail in front of them through their `layer`. After
editing them, run `yarn workspace @apps/petrinaut-website examples:generate`.
Their models are under `public/models/pet-weekly-schedule`. The scene shows
state through physical features only: it has no signs or state lights. Hover over
a machine, a tank, a pallet or a truck to read its order, why the filler has
stopped, and whether syrup is mixing, ready or in use. The text says only what
the net knows. The net counts two syrup tanks without saying which holds which
order, so both list what the two hold. It has one kind of random stop, so the
filler is "under repair" after a jam and a fault alike.

## Example embeds and oEmbed

Canonical example pages live below `/examples`. The JSON oEmbed endpoint at
`/api/oembed` accepts their production URLs and returns an
`/embed/examples/...` iframe. Canonical pages send both CSP `frame-ancestors
'none'` and `X-Frame-Options: DENY`; only the dedicated embed routes permit
third-party framing. Every page also sends `upgrade-insecure-requests`: the deployed Brunch agent runs behind a proxy,
sees plain HTTP and returns `http://` stream URLs, which an HTTPS page would otherwise block as mixed
content. The returned iframe is sandboxed with
`allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox`
and does not send a referrer. The popup permissions are what let the preview's
**Full view** link open the model in a new tab: a sandbox without them drops
the navigation, and without `allow-popups-to-escape-sandbox` the full page
would inherit the embed's sandbox.

Because this is a client-rendered SPA, a static `index.html` discovery link
cannot include the current example URL. `FullExamplePage` adds the standard
`application/json+oembed` link to the document head after the route mounts.
Consumers that do not execute JavaScript must call `/api/oembed` directly or
use provider-pattern discovery instead.

### Optimization demo

The demo at [http://localhost:5173](http://localhost:5173) runs the optimizer
in the browser: the Optuna study runs in a Pyodide web worker and each
optimization step runs on Petrinaut's own experiments backend, so no Python
service is involved. A sweep's Parameters card in the Experiments tab offers
**Optimize**. The first optimization in a browser downloads the Python runtime
from jsDelivr and Optuna from PyPI; later runs use the browser cache.

## Environment variables

| Name                                | Required         | Used by          | Notes                                                                                                            |
| ----------------------------------- | ---------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| `OPENAI_API_KEY`                    | for chat to work | AI functions     | OpenAI key that `api/chat.ts` and `api/edit.ts` call the model with.                                             |
| `OPENAI_VOICE_API_KEY`              | for voice        | voice API        | Dedicated OpenAI key used to create Voice WebRTC sessions.                                                       |
| `PETRINAUT_OPENAI_VOICE_ENABLED`    | no               | voice API        | Set to `true` to enable voice, including in production.                                                          |
| `PETRINAUT_VOICE_PROVIDER`          | no               | voice API        | `realtime` or `live`; see [provider defaults](#voice-provider-defaults). Invalid values disable Voice discovery. |
| `TYPESAFE_API_KEY`                  | for judgment     | voice API        | Server-only TypeSafe key for Live utterance experiments.                                                         |
| `PETRINAUT_LIVE_UTTERANCE_JUDGMENT` | no               | voice API        | `log` judges eligible Live transcripts alongside submission, in local development and previews. Others are off.  |
| `PETRINAUT_AI_MODEL`                | no               | AI functions     | Overrides the model id of both; the default is `stockAssistantModel` in `src/shared/stock-assistant-model.ts`.   |
| `PETRINAUT_AI_REASONING_EFFORT`     | no               | `api/chat.ts`    | Overrides the reasoning effort; the default is `stockAssistantModel.reasoningEffort`.                            |
| `VITE_BRUNCH_CHAT_ENDPOINT`         | for Brunch       | website          | Base URL of the mounted Brunch Flue route, such as `https://<brunch host>/agents/petrinaut`.                     |
| `VITE_PETRINAUT_DEFAULT_ASSISTANT`  | no               | website          | Build/start fallback: `stock` (default) or `brunch`; explicit stored choices still win.                          |
| `SENTRY_DSN`                        | no               | `vite.config.ts` | Wired into the bundle via `__SENTRY_DSN__` at build time.                                                        |

Local values live in `.env.local`; Vite's `loadEnv` (see [`vite.config.ts`](vite.config.ts)) copies them into `process.env` for both the dev server and the API functions. In production, set these in the Vercel project settings.

### Voice provider defaults

The website defaults to Live in every environment. **Realtime mode** in Labs
selects Realtime for this browser. `PETRINAUT_VOICE_PROVIDER` remains the
discovery default for clients without a provider picker; it does not override
the website's Labs choice or restrict either provider's session endpoint.
An invalid value still disables Voice discovery. Both providers require
`PETRINAUT_OPENAI_VOICE_ENABLED=true` and a dedicated `OPENAI_VOICE_API_KEY`;
sessions are billed to that key.

### Experimental Brunch-backed Live interview (FE-1664)

With **Realtime mode** off, Live uses GPT-Live-1 for conversational audio while a
separate `gpt-4o-transcribe` session supplies finalized user text to Brunch.
Brunch remains the canonical conversation, domain and tool authority. Settled
Brunch prose is offered to Live as delegation-correlated commentary; Live has no
tools and must not answer domain questions independently. These instructions are
best effort, not an enforced speech boundary.

Each admitted Live turn includes the complete finalized transcript and optional
verbatim brief excerpts. Missing-field placeholders are not submitted as facts
or unresolved questions. Brunch interprets short replies and instructions in the
existing conversation; the extractor does not resolve their meaning. Finalized
words are saved in Brunch history, while spoken captions remain browser-local.

From the repository root, with `OPENAI_VOICE_API_KEY` already exported (or in
this worktree's `apps/petrinaut-website/.env.local`):

```sh
# Initial local preparation, without inference:
turbo run build --filter '@apps/brunch-agent^...' --filter '@apps/petrinaut-website^...'
yarn workspace @apps/petrinaut-website codegen
yarn workspace @apps/petrinaut-website examples:generate

# Live input and answers use the existing Brunch route.
PETRINAUT_OPENAI_VOICE_ENABLED=true PETRINAUT_VOICE_PROVIDER=live yarn dev:brunch
```

Open [http://localhost:4915/new](http://localhost:4915/new), dismiss the tour if shown, open the AI panel,
and select the waveform **Start voice mode** action in the empty composer.
Read the audio-processing and text-retention disclosure, acknowledge how voice
data is handled, then choose **Start voice**. **Cancel** returns to text without starting a session.
Only that last action requests microphone access and a billable Live session.
Use headphones for the first trial. HTTPS or localhost and an OpenAI project
with GPT-Live-1 access are required.

Once connected, the Voice dock replaces the composer. It shows **Thinking** while
a Brunch request is submitted or streaming, **Speaking** during active playback,
and **Listening** when both are idle. Connection and error states take precedence.
Thinking is a local work indicator, not a spoken progress update.
The consent panel uses a plain voice-permission heading. Local WebRTC audio levels
drive the microphone ribbon and Speaking indicator; Listening means the session
is open for input, including while output is active. These are activity indicators,
not authoritative turn boundaries or proof of heard playback. Browsers without
audio-level telemetry omit the animated input level; Brunch work still shows Thinking.
There is no separate experiment panel, replay menu, or microphone toggle.
Connection errors return to setup; starting again requires fresh consent.
Brief WebRTC interruptions show **Connecting** while the existing session has up
to the connection timeout (15 seconds by default) to recover. Media stays open;
no new session is created and no input is replayed. End still stops both directions
immediately. A failed connection or an expired recovery deadline ends the session.

**End voice mode**, **Cancel** during setup, closing the panel, switching to text,
changing conversation, and leaving the page stop both Voice transports and local
capture. Starting again creates fresh Live and transcription sessions; there is
no resume, replay, automatic retry, or input resubmission.

To return to the **unchanged integrated Realtime path**, Exit, stop the panel
dev command with Ctrl-C, configure the existing local Brunch environment, and run:

```sh
PETRINAUT_OPENAI_VOICE_ENABLED=true PETRINAUT_VOICE_PROVIDER=realtime yarn dev:brunch
```

Reload the page before starting a new session. Unsetting
`PETRINAUT_VOICE_PROVIDER` also selects Realtime locally (Vercel previews
default to Live; see [provider defaults](#voice-provider-defaults)). Provider/config selection is
pinned for the mounted conversation; there is no provider switching or input
resubmission mid-session. The launcher sets the `/agents/petrinaut` route;
the ordinary website launcher still needs `VITE_BRUNCH_CHAT_ENDPOINT` configured
to expose Voice. Export variables to the launcher directly or use `.env.local`;
the website's generic Turbo `dev` task does not forward arbitrary shell variables.

#### Manual test — 10–15 minutes

1. Explain a familiar process and answer one Brunch follow-up.
2. Hesitate, elaborate, and correct a consequential detail. Confirm each retained
   finalized utterance appears once in canonical history and later questions use
   the correction.
3. Request one available model operation. Compare the spoken result with settled
   Brunch text and inspect the actual Ledger and model effect.
4. Speak while Live responds and interrupt it acoustically. Record lost input,
   overlap, unsupported acknowledgements, independent questions, or unsupported
   completion claims separately from canonical Brunch behavior.
5. End Voice mode and confirm microphone capture and speaker playback stop.

Use headphones while the known phantom-input risk is investigated. Server VAD can
split hesitation into multiple finalized items; items that arrive while Brunch is
busy are merged into one turn, as described below. See [MISSION.md](MISSION.md) for the current
acceptance limits and manual proof obligations.
The existing unauthenticated Voice endpoint risk below also applies to Live;
do not expose this local experiment publicly without addressing that boundary.

Two kinds of finalized transcript never reach Brunch. A transcript with no
letters or digits, such as ".", is handled like empty input. A transcript of
up to three words whose speech started while Live was audible, or within half a
second after, is dropped: these are almost always Live's own audio leaking back
and misheard as speech. Live isn't audible while the speaker is muted or at
zero volume. A GPT-Live delegation doesn't exempt the transcript, because
GPT-Live can delegate its own echo. A real interruption of three words or fewer
still stops Live, but its words don't reach Brunch. Neither case shows a
notice.

Each GPT-Live delegation goes to the latest finalized transcript still without
one, or waits for speech that the transcription session already reports as
started. Live and transcription use independent sessions, so a delegation that
arrives while neither condition is visible has unknown ordering: it is deferred,
never attached to later speech, and closed only by Stop, a Brunch error or the
end of Voice mode. A delegation observed while transcription speech is pending
is closed if that speech is later filtered, instead of shifting to the next
answer. `delegation.deferred` and `delegation.closed` record these outcomes
with only the delegation ID and a fixed reason.

The composer holds one voice input until Brunch admits it. Speech that finalizes
in the meantime waits in a queue instead of being dropped; once the composer is
free, everything queued goes to Brunch as one turn, joined by blank lines in
spoken order, up to the 32,000-character limit; whatever does not fit goes in
the next turn. The newest delegation in the turn gets the answer, and Live is
told the older ones were merged into it. If speech starts before an input is
submitted, its words join the next finalized input in the same conversation;
queued words also wait for that input. A single utterance over the limit, and
withdrawn words that would not fit with the next input, stay in the
conversation as an unsent message to send from the composer, as do queued words
when Stop or a Brunch error ends the turn. `input.queued` and `input.merged` record these outcomes with input and
delegation IDs only; `input.merged` gives `reason: "composer-busy"` or
`reason: "speech-started"`.

#### Speaker echo check — 10 minutes

The transcription session requests English, far-field noise reduction and
per-token log probabilities. None of these removes Live's own voice from the
microphone; only the browser's echo cancellation can. To see whether that voice
gets through, open DevTools, enable the **Verbose** console level and filter by
`[Petrinaut Live trace]`:

- `capture.settings` shows the echo cancellation, noise suppression and
  automatic gain control the browser applied, at start and after a microphone
  switch.
- `echo.output` follows each stretch of audible Live output plus a one-second
  tail. It reports the peak microphone level, the browser's mean echo return
  loss and mean echo return loss enhancement in dB, each when reported
  (`echoReturnLossSamples` and `echoReturnLossEnhancementSamples` count them),
  transcription speech starts, and GPT-Live input transcript fragments that
  began after its output did. `liveOutputFragments` shows whether output
  transcripts arrived; without them `liveInputFragments` stays at zero.
- `input.finalized` marks speech that started during output with
  `startedDuringOutput`. `sinceOutputMs`, present when Live was audible in the
  second before, is the time from its last audible moment until the speech
  start was reported. Below about 100 means Live was still audible; from 500,
  the speech doesn't count as started during output. The window is measured
  from when `speech_started` arrives, because its `audio_start_ms` is on the
  audio stream's clock rather than the page clock the output stretches use. The same line records the
  transcription's confidence from its per-token log probabilities:
  `logprobTokens`, and when any were returned, `meanLogprob` and `minLogprob`.
  `peakMicrophoneLevel` is the loudest microphone sample from a second before
  the speech start was reported until the speech stopped. Nothing is dropped on
  confidence or loudness yet. `overlappedOutput` is true when the speech, from
  its reported start until it stopped, met audible output or the second after
  it.
- `input.ignored` with `reason: "short-during-output"` marks a short transcript
  that started during output and was not sent to Brunch.
- `filter.shadow` with `reason: "echo"` marks a transcript the echo check would
  skip. The check runs in shadow, so the transcript is still handled as before
  and can also appear as `input.ignored`. It compares speech that overlapped
  output, in memory only, with Live's output transcript from three seconds
  before the speech started until it stopped. Six or more words count as a
  repeat when they mostly match Live's words in order; fewer count only when
  they appear together, in order, in Live's words.
- `filter.shadow` with `reason: "doubtful-short-during-output"` tries a narrower
  three-word rule: short speech during output counts only when its least
  likely token has a log probability below -1.9 (`minLogprob`) or it repeats
  Live's words as the echo check defines them. The three-word rule still
  decides. An `input.ignored` line with `reason: "short-during-output"` and no
  `filter.shadow` line from this stage is speech the narrower rule would have
  sent to Brunch.
- `filter.shadow` with `reason: "filler"` marks a transcript made only of
  hesitation sounds, backchannels such as "mm-hmm", or thanks. Answer words such
  as "okay", "yes" and "right" are not filler. `reason: "control"` marks one that
  only asks Live to wait, hold on or stop. Both run in shadow, so the transcript
  is still sent to Brunch; see
  [log mode on previews](#log-mode-on-previews-fe-1779) for comparing them with
  the model's judgments.

On laptop speakers, on a speaker chosen in the audio settings, and on
headphones, answer three Brunch questions and stay silent while Live speaks
each reply. Any speech start, input fragment or `startedDuringOutput: true`
during a reply means echo reached the microphone path; also note whether Live
stops itself mid-sentence. Then interrupt a reply once with a sentence of your
own and once with a short answer such as "Yes". Each `filter.shadow` line
should match a phantom in the conversation, and the interruptions should
usually get none. After any `delegation.deferred` line, note whether Live
speaks without a Brunch reply: what GPT-Live does with a delegation left open
is not yet known. The traces are local development diagnostics and contain no
audio or text.

#### Noise check — 5 minutes

The transcriber can turn a non-speech sound into a word, such as "Okay." or
"Certainly.", while Live is silent. To see whether confidence or loudness tells
those apart from real speech, wait until Live is silent, then make a few
non-speech sounds (a cough, typing, a chair creak, a desk tap) and give a few
short answers such as "Yes" and "Seven". Match each `input.finalized` line to
the conversation by order, then compare `meanLogprob`, `minLogprob` and
`peakMicrophoneLevel` between the invented words and the real answers.

#### Log-only utterance judgment (FE-1771)

With `TYPESAFE_API_KEY` set, start the local experiment:

```sh
PETRINAUT_OPENAI_VOICE_ENABLED=true PETRINAUT_VOICE_PROVIDER=live PETRINAUT_LIVE_UTTERANCE_JUDGMENT=log yarn dev:brunch
```

After the existing duplicate, empty, oversize and admission checks, each eligible
finalized transcript gets one System One request through the same-origin
`/api/voice/utterance-judgment` endpoint. Judgment runs alongside Brunch submission:
it neither delays admission, rewrites text nor drops another utterance while
waiting. The last successfully offered Brunch prose is context, not proof of
audio playback. Both text fields are sent to TypeSafe; neither is logged.

Local `[Petrinaut Live trace]` records include one `judgment.result` per request
with `contribution`, `confidence`, `latencyMs`, a provisional `decision` at the
0.8 threshold, and `applied: "submit"`. Failures have null contribution/confidence.
The log-only browser measurement window is 10 seconds, with a 12-second server
safety bound. This longer window measures results missed by the initial
one-second cutoff; it is not an enforcement deadline and never delays submission.
Report the successful-judgment p50 and counts completing within 500 ms, 1 second,
and 2 seconds separately from failures/timeouts, which are not successful latency
samples. Log mode runs in local development (`NODE_ENV=development`, no
`VERCEL_ENV`) and on Vercel preview deployments; production keeps it off.
Browser traces are recorded only in local development; previews rely on the
server log described under [log mode on previews](#log-mode-on-previews-fe-1779).
Origin checks and the per-client rate limit are not authentication.

Acceptance requires a real log-only support-desk run: opening modelling request,
"okay", a staffing range, Brunch's question repeated back, and "hang on". Retain
the five metadata-only triples and latency p50, verify one unchanged submission
per eligible utterance, and check `JSON.stringify(trace)` contains none of the
spoken or offered text. Synthetic fixtures and a working endpoint do not prove
classification quality or real latency. Log mode never enforces its decisions.

#### Log mode on previews (FE-1779)

Log mode also runs on Vercel preview deployments (`VERCEL_ENV=preview`), with
the same server-side keys and Live enablement as above. Production keeps it off
whatever the variable says. Judgments stay out of the submission path: every
eligible transcript is submitted exactly as it would be with the mode off.

The endpoint has no caller authentication. Its same-origin check stops other
websites, not scripts, so each client IP is limited to 30 judgments a minute;
on Vercel, requests without a resolvable client IP are rejected. The limit
lives in function memory, resets on cold start and is not shared between
instances, so it slows misuse of `TYPESAFE_API_KEY` rather than preventing it.
Give previews a dedicated TypeSafe key with low usage limits and alerts, keep
local dev servers private, and unset the variable and redeploy to end the trial.

Each request that passes the mode check writes one `[Petrinaut voice]` line
with `operation: "utterance-judgment"` to the server log (the Vite terminal
locally, Vercel runtime logs on previews): `mode`, `outcome`, `status`,
`durationMs`, and when known `contribution`, `confidence` and `upstreamStatus`.
It never includes text, client IPs or provider bodies. On a preview, filter
Vercel runtime logs by `utterance-judgment` and compare `contribution` and
`outcome` counts with what was said.

The deterministic `filler` and `control` stages run in shadow next to these
judgments. In a local run, pair each `filter.shadow` line from those stages
with the `judgment.result` line for the same `inputId`: filler should match
`social_or_backchannel` or `no_content`, and control should match `control`.
Also note judgments that withhold an input neither stage traces. If the word
lists agree with the model on the inputs that matter, they can be switched on
and the TypeSafe call and its rate limiter removed; if not, the disagreements
show which phrases the lists miss.

### Brunch Voice mode

The following describes Realtime, the default provider in production and local development. Voice mode is disabled by default. To enable it, configure a real
`VITE_BRUNCH_CHAT_ENDPOINT`, set `PETRINAUT_OPENAI_VOICE_ENABLED=true`, and
provide a dedicated `OPENAI_VOICE_API_KEY`.

Production Voice is temporarily unauthenticated. The same-origin check rejects
ordinary cross-site browser requests, but a non-browser caller can spoof its
`Origin` header and create billable Realtime sessions. Use a dedicated OpenAI
project with low usage thresholds and alerts, monitor it while Voice is
enabled, and set `PETRINAUT_OPENAI_VOICE_ENABLED=false` immediately if usage is
unexpected. Revoke or rotate the dedicated `OPENAI_VOICE_API_KEY` in OpenAI,
then update the deployment secret before re-enabling Voice. FE-1622 tracks
adding caller authentication.

Text and Voice mode use one assistant transcript and composer. When Voice mode
is available, the empty first-run prompt and empty composer show a waveform
action; non-whitespace text replaces it with **Send**, and a busy assistant
shows **Stop**. Starting Voice mode opens an inline, versioned consent
disclosure before requesting microphone access. The disclosure also provides a
microphone check and is remembered in browser storage only after Voice mode
starts.

When Brunch is the assistant, typed turns and completed Voice transcripts both enter
the same mounted Flue conversation route. Each logical turn carries a stable
delivery key so a replayed request converges on the existing admission instead
of creating another turn. If admission cannot be confirmed, the UI reports the
ambiguity and does not retry automatically. **Stop** requests a durable Brunch
abort before the panel cancels its local response stream. Local playback
cancellation remains separate and does not alter canonical history. Canonical
Flue history is the source used when the same net is reopened. Automated
coverage guards a locally submitted turn from an older hydration snapshot and
does not resubmit turns or replay settled audio. The real hard-reload witness is
still pending, so reload parity is not yet claimed for this preview.
Stopping an admitted response supplies Live with quiet, bounded context identifying
the request and its correlated visible partial answer. Failed responses and
unconfirmed admissions receive separate status instructions. **Continue** enters
Brunch as a new request in the existing conversation, not a replay of the stopped
submission or its tools. Partial-answer context never enters the completed-answer
speech path. Delivery and provider interpretation remain best effort.
Voice-origin client-tool results retain their markers in Flue history. Direct
spoken user turns remain canonical text, but Flue 2.0.3 does not yet expose the
caller delivery metadata needed to restore their Voice chip after reopening.

Browser execution and its continuation keep the shared composer busy; a local tool failure reaches Voice as an error rather than an apparently completed response. Durably aborted history entries retain their stopped label. If the Flue step has already completed, Stop can withhold not-yet-started browser work locally but cannot durably record that withholding: a reopen can recover those calls as pending. This cancellation/reopen limitation remains unresolved; the local guard is not a durable cancellation claim.

An active session stays at the end of the transcript. Its compact divider shows
a waveform and **Connecting**, **Listening**, **Speaking**, **Paused**, or a
recovery state. Listening levels follow microphone input; provisional words
appear immediately above the divider in an ephemeral user-style bubble. The
bubble is replaced by the finalized message or pending-question tool output,
which retains a waveform indicator without duplicating the answer. Provisional
transcription and Realtime audio are not persisted as chat history.

The text composer remains available. Sending typed text ends Voice mode first,
then submits the draft exactly once through the same conversation; a failed
handoff restores the draft. Closing the assistant pauses capture and speech
before hiding it. Reopening preserves the mounted session in **Paused** state.
With **Interruption by speaking** disabled, the dock exposes **Your turn** while
canonical audio owns the turn. That action
clears pending input and output, waits for the provider's matching
acknowledgements and response terminal event, and only then opens the
microphone for fresh capture. Its playback menu offers **Repeat question** and
**Read full response**. Full-response replay becomes available once the matching
response and audio output have both finished, enqueues all exact retained
canonical segments in order, and is disabled during capture, submission,
cancellation, pause, and errors. **Repeat question** has the same safety gates
and replays the whole finalized assistant text of the folded turn; while the
turn is still continuing through tool work, or produced no finalized text, the
action stays disabled rather than guessing from a partial segment.

The browser sends its SDP offer to this app; the server initializes a trusted
`gpt-realtime-2` audio-input/audio-output session through OpenAI's unified
Realtime call endpoint. The provider key, model, instructions, language, and
session configuration stay server-side; the transcription vocabulary is shared
with the browser's local admission filter. Realtime exposes no tools, uses
`tool_choice: "none"`, and configures semantic VAD to detect an input boundary
without creating a model response.

Realtime is the disposable media plane: it carries microphone and remote audio,
detects complete turns, and transcribes input. Brunch remains the control plane
and sole authority for questions, captures, state, completion, and durable
history. The bridge accepts only
`conversation.item.input_audio_transcription.completed` as an answer, ignores
model function arguments, and submits the normalized transcript through
Petrinaut's shared composer path. Connection epoch, item id, and content index
form its stable identity. Duplicate, empty, failed, unavailable, and over-limit
transcripts never submit; recoverable failures leave a not-heard or too-long
notice in the dock. Provisional transcription remains display-only.
Only interruption-originated completions receive local prompt-regurgitation
and self-echo checks before admission or pending-answer retention. Comparison
uses NFKC, lowercase, punctuation removal, and whitespace collapse. Exact
normalized active-playback echoes are rejected at any length; fuzzy comparison
requires at least 80% ordered bigram overlap and minimum lengths of eight tokens
for the vocabulary prompt or six for active canonical playback. The playback
reference is captured when interruption starts, excludes queued speech and
history, and is released on completion or lifecycle cleanup. Rejections produce
only content-free diagnostics; they create no answer, error, or pending-answer
notice. Short novel answers remain valid and the admitted payload keeps its
original casing and punctuation.

The bridge waits for the correlated Brunch turn before returning canonical
speech segments to Realtime. It instructs Realtime to speak only those
segments. Generated audio is not a verbatim recording: canonical Brunch text
remains visible and authoritative. **Interruption by speaking** is enabled by
default: speech detection immediately cancels generation and clears output audio,
never the input buffer. If new speech cancels brief preparation before admission,
the finalized words remain in the composer as an unsent message. Stop and session
teardown still withdraw them. The completed answer waits if Brunch is still busy.
False speech detection may still stop playback even if the transcript is later
discarded. Disable this browser-saved preference for half-duplex capture: the
microphone closes during assistant output, and audio captured before a completed
**Your turn** handoff cannot become a later answer.

The local Brunch preview reaches the mounted route through its same-origin, protocol-preserving proxy; this does not establish remote authentication or public ingress. Denying microphone permission leaves the text composer available and submits nothing to Brunch. When Voice mode cannot continue, the inline recovery state distinguishes microphone, connection, and other Voice failures, explains the next action, and offers **Reconnect** where appropriate. Sanitized error codes and diagnostic references remain collapsed under **Technical details**.

Realtime connection, transcription, and canonical speech timings use random
request IDs, and the existing Brunch transport provides its own request
correlation. Browser and server diagnostics report only operation, stage,
outcome, duration, request ID, and—where applicable—status, rejection reason, or a sanitized error
code. Voice responses also expose privacy-safe `Server-Timing` metrics. These
diagnostics never record audio, SDP, transcript or prompt contents, canonical
speech text, credentials, or provider response bodies. Production Voice remains
behind the explicit server configuration, which is an operational switch rather
than caller authentication.

## Testing the API against the built output

A plain `yarn build && yarn vite preview` only serves the static `dist/` assets - `/api/chat` will 404 because the dev plugin is not loaded by `vite preview`. Use one of the options below to exercise the production code path locally.

### Option A: `vercel dev` (recommended)

Closest to the real Vercel runtime. It builds the site, bundles the function, and serves both from a single port using the actual Node runtime + routing layer.

Requires linking to a Vercel project. If you don't have access, go for Option B (or just use `turbo run dev` instead).

```sh
cd apps/petrinaut-website

npx vercel link # first-time setup

npx vercel dev             # builds + serves on http://localhost:3000
```

Notes:

- `vercel dev` does not read your existing `dist/`; it rebuilds. If you specifically need to inspect the artifact you already produced, use option B (or amend the devCommand in vercel.json to remove the build step).

### Option B: `vite preview` + a sibling Node API server

Useful when you want to serve the literal `dist/` artifact you just built and avoid the Vercel CLI. It is two processes, glued together by `preview.proxy`.

1. Add a proxy entry to `vite.config.ts` (only needed while you are testing this flow):

   ```ts
   preview: {
     proxy: { "/api": "http://localhost:3001" },
   },
   ```

2. Create a throwaway `scripts/preview-api.mjs` that mounts the same handler with `createServerAdapter`:

   ```js
   import { createServer } from "node:http";

   import { createServerAdapter } from "@whatwg-node/server";

   import handler from "../api/chat.ts";

   createServer(createServerAdapter(handler)).listen(3001, () => {
     console.log("preview API listening on http://localhost:3001");
   });
   ```

3. Run them side by side (Node 22.6+ can execute the TypeScript entry directly with `--experimental-strip-types`):

   ```sh
   yarn build
   yarn vite preview                                          # :4173
   node --experimental-strip-types scripts/preview-api.mjs    # :3001
   ```

`/api/chat` requests against `:4173` will be proxied to the local API server, which loads the same handler the deployed function uses.

## Known caveats

- **In-memory rate limiting.** [`api/chat.ts`](api/chat.ts) and [`api/edit.ts`](api/edit.ts) each key rate-limit buckets by the client IP that Vercel's edge writes into `x-forwarded-for` (which Vercel actively prevents the caller from spoofing - see the [request headers docs](https://vercel.com/docs/edge-network/headers/request-headers)). Each function keeps its own bucket map in memory, so it resets on cold start and is not shared between concurrent function instances.
- **`vercel-build.sh` deletes the repo-root `.env`.** This is intentional (mise picks it up otherwise), but worth knowing if you run `vercel dev` locally and keep secrets there.
