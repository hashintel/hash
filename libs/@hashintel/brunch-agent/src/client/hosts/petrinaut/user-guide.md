# AI Assistant

This page describes Brunch's assistant, which a host adds to the Petrinaut editor as a plugin. It can build a net from a natural-language description, review or revise an existing one, read TypeScript compilation diagnostics, run experiments, and consult its own user-guide pages to answer "how do I ..." questions. The host application controls whether the assistant and its tools are available. The Petrinaut website offers Brunch alongside its separate native assistant; HASH offers Brunch for editable saved process nets when its connection is available. HASH uses `petrinaut_*` tool names for editor operations, while the website uses the canonical Petrinaut tool names.

## Opening the panel

Open the assistant in any of these ways:

1. **AI button** in the bottom toolbar (Edit mode only). Click it to open the panel; click again to close. The tooltip is "Show AI assistant" / "Hide AI assistant".
2. **First-run prompt**. When you load Petrinaut against an empty net, a centred prompt appears. Type a description and its trailing action becomes **Send**; select it to open the panel with your message already in flight. The prompt offers text only. Dismiss the prompt with the **X**, by clicking outside it, or by pressing **Escape**; it is hidden for the rest of the session once dismissed.
3. **Command palette**. Choose **Toggle AI assistant**, or press **Cmd/Ctrl+Shift+K** directly. This opens the assistant and focuses the message field, or closes it when already visible. Reopening preserves the conversation and docked or floating layout. The command keeps you in your current view. This command is available when the host provides an AI assistant.

The assistant stays available across **Edit** (Canvas or Definitions), **Simulate**, and **Actual** modes. Switching views preserves your conversation, draft, and active response. The panel resizes by dragging its left edge. Text and voice share the primary transcript. Hosts can name that tab and add a second tab for related content. Select a tab to switch views, or use the left/right arrow keys while a tab is focused. Switching does not end a response or clear your draft; the composer and active controls remain available.

Some hosts mark activity that happened in the tab you are not viewing. A numbered badge counts unseen host-content updates; viewing that tab acknowledges them. A dot on the transcript tab means the conversation completed, errored, or was stopped while you were viewing the host tab; returning to the transcript acknowledges it. These acknowledgements are panel state, not durable conversation or document records, and reset when the mounted conversation is replaced.

### Docking and floating

The assistant opens in a sidebar at the far right of the editor. It sits flush against the viewport, beside the canvas and its properties panel. Its left divider and resize highlight span the full panel height. The sidebar slides in at its full width while the canvas makes room. Closing it returns that space to the canvas.

Experiment and Scenario panels make room for the docked assistant too. Their fullscreen presentation fills the main view beside it. Resizing or closing the assistant adjusts the available space; floating the assistant lets it sit above the open panel.

The bottom toolbar stays centered on the remaining main view, moving when needed to avoid overlapping its panels.

Choose **Float AI assistant** in the header to detach it into a rounded panel over the canvas. The canvas expands smoothly to reclaim the sidebar's space, and the floating panel reserves no space at the right edge. Drag anywhere in the header outside the tabs and action buttons to move it, or focus **Move AI assistant** and use the arrow keys. Hold **Shift** with an arrow key to move farther. The floating panel stays within the editor when the window changes size.

Choose **Dock AI assistant** to return it to the right sidebar. Switching between these layouts keeps your draft, conversation, and active response. Resize the sidebar from its left edge. When floating, drag the left or right edge to change its width, the top or bottom edge to change its height, or any corner to change both together. The opposite edge or corner stays fixed, and the panel stays inside the editor. Resizing only one dimension preserves the saved size of the other, even when the editor is too small to display it in full. Closing and reopening the assistant keeps your layout choice and floating height for the editor session.

Hovering a floating side highlights its straight border, fading out before each corner. Hovering a corner highlights its rounded border and fades along the two adjoining edges. Drag the corner to resize both dimensions.

The header text is not selectable. Header icons animate on hover and click unless reduced motion is enabled. A host can add its own buttons beside the header's actions.

## The conversation

Press **Enter** or choose **Send message**. **Shift+Enter** adds a line. The field starts as a single line beside the action button and grows with your message. Your message leaves the field as soon as you send it, and comes back to the field if it couldn't be sent. In Brunch Chat, the field says **Continue iterating...**, and its button is Send, or Stop while a response is running. **Waiting for your decision** marks an open approval; **Experiment running** marks an active run. Suggestion chips hide while Brunch is working and return when idle. The transcript follows new text as it arrives, and an answer that grows as its formatting, code highlighting or a diagram finishes drawing. Scroll up and it stays where you are reading; **Scroll to latest** takes you back to the end, where it follows again. Opening a section yourself doesn't scroll the transcript.

The primary tab reads **AI** unless the host names it. In Brunch it reads **Chat**. Your messages appear in right-aligned grey bubbles. Each Brunch turn groups its work in a neutral disclosure, followed by a light-blue answer and any produced cards. Suggestion chips wrap to fit the panel. Empty-net starters are supplied by the host: the Petrinaut website offers demo examples, while HASH does not. Existing models offer review and explanation suggestions.

As soon as you send, **Working…** and a small blue spinner appear in the
transcript, where that turn's activity will appear. Once the response arrives, its **Working…** activity header takes over
in the same place and keeps the spinner until the work ends; there is no
duplicate status below it. Suggestion chips keep their space while hidden and
cannot be activated during work. The spinner stays still with reduced motion
enabled. While viewing Ledger, a status row above the composer reports
**Working…** instead.

A host can add its own controls and status around the composer. In Brunch, host controls sit at the left edge of the composer, apart from Send and Stop. A host status row sits above the composer. Brunch also shows host notes, such as a change of setting, in the transcript: a short line with an information icon unless the host supplies its own content.

Answers and thoughts are written in Markdown, which the panel draws with [Streamdown](https://streamdown.ai) as the text arrives. Streamdown is not part of the editor's first load: it starts loading when the panel is opened or when an answer is first drawn, such as a conversation's earlier answers, so it is never downloaded while the assistant goes unused, and until it arrives an answer shows as plain text with its line breaks kept. It loads once per page; if it fails to load, the error is reported once to the host's error tracker and every answer and thought shows as plain text for the rest of the page. Headings, lists, quotes, links, code, and GitHub's Markdown additions (tables, strikethrough, task lists and footnotes) draw in the panel's own styles. While an answer is still arriving, unfinished formatting at its end, such as an unclosed `**`, draws as what it will become; once the answer is complete, it shows exactly the text the model wrote. A half-written table row or an unfinished code block draws as a row or a code block either way. A table fits the panel's width, breaking its cells between words; when its columns still can't fit, the table scrolls sideways inside its own frame rather than the panel scrolling. Code blocks draw as plain text unless the host turns highlighting on, by passing `highlightCode: true` in the session it gives `BrunchProvider`; the Petrinaut website does, HASH doesn't. With it on, code blocks are syntax-highlighted for TypeScript and JavaScript (including JSX), shell scripts and console sessions, JSON, Python, YAML, SQL, HTML, CSS, diffs and Markdown, under their usual names and short forms (`ts`, `sh`, `yml`, `py`, `md` and so on). The highlighter loads only when an answer first contains a code block, never while highlighting is off, and a block in any other language, or with no language, draws as plain text. A `mermaid` block draws as a diagram, with links and images in it turned off; while the answer is still arriving, it shows the last diagram that drew, or a placeholder until one does, never an error, and a diagram that still fails once the answer is complete shows its source as code with the error beneath. A diagram too large to draw safely fails the same way, with the renderer's message about the limit: any diagram whose drawing comes to more than 250,000 characters, checked after it is drawn and before it reaches the page, and a flowchart with more than 500 connections, checked before it is drawn. Diagrams of the size an answer usually holds stay far below both. Code blocks and diagrams keep their light colours when the host is in dark mode, since the highlighter's colours and the diagram's come from a light theme. The highlighter and the diagram renderer each load once per page: if one fails to load, the error is reported once to the host's error tracker, and for the rest of the page code blocks, or diagram sources, draw as plain text with no message, since nothing in the answer is at fault. Because the model writes this text, the panel limits what it can do: it shows no images at all, not even their alt text, since loading one would contact another site without a click; a link keeps its address only when that is a full `https:`, `http:` or `mailto:` address, and otherwise shows its text alone, not as a link; a web link opens in a new tab, so following one never takes the page away from the editor; and HTML in the text shows as the literal text it is, never as elements. Bare web addresses (`www.…`) and email addresses become links under the same rule.

An answer offers **Copy** as soon as its text is finished, even while Brunch is still working on the turn, for example recording it in the Ledger; a line under the answer says what is still running. **Retry** appears once the response has ended. The latest answer keeps these controls visible; older answers reveal them on hover or keyboard focus. Touch screens keep them visible. Copy keeps the answer's Markdown and briefly shows a check mark after copying succeeds. Retry sends that answer's original prompt as a new turn, keeping the previous answer and any unsent draft. It can lead to new tool calls, just like sending the prompt yourself. Retry is unavailable while another response is active.

Brunch opens activity and streaming thoughts when work starts. Activity, thoughts,
and tools keep your open/closed choices as more text arrives, tools finish, or the
response completes. Every thought and tool stays in the transcript, so long
activity scrolls with the conversation rather than inside its own area. **Working…**
stays until the response ends, then becomes **Activity · Ns**; history without
timing says **Activity**. Previously completed turns start collapsed. A new
**Approval required** request reveals its controls. Expand
activity to inspect **Thought for Ns** and **Used N tools**. Stopped
work says **Stopped after N tools** and retains a **Response stopped** note.
Unfinished tools show **Cancelled** while completed rows keep their results.
Timing is shown when supplied or observed during this session; unavailable tool
durations show a dash. Disclosure icons are neutral; status dots distinguish
pending, completed, and failed tools.

Before Brunch removes model elements, an approval lists the requested removals. Associated arcs or references may also be removed. An update that would itself remove arcs or fusion memberships asks the same way: unmarking a component port that something outside its component uses, or pointing a component instance at another component, of the document or of a library. So does moving a fusion from one place or port to another, which takes the first out of the fusion. **Allow** applies that removal; **Deny** withholds that call and tells Brunch nothing was changed. Brunch's later calls in the same response wait until you answer, then continue to run. **Always allow** permits later removals only in the current mounted conversation, until you leave or reload. It does not grant permission for another conversation or browser session. Stop cancels a pending approval. Auto-layout confirmation depends on the tool entrypoint; see below.

Where the application offers libraries of components, Brunch reads which ones the net imports and which are on offer, with the components, ports and parameters of each. It places instances of those components and wires their ports as it does any others. It cannot open or change a component of a library, and a library that is still being fetched, or that failed, has nothing for it to place yet.

A spoken turn reads differently from a typed one. A small neutral voice-bars icon marks your message; typed messages have no icon. Where the host provides them, a collapsed brief sits directly under your message, the spoken reply comes before the work, and a wrap-up follows the produced cards. The brief reads **Request sent**, or **Sent without preparation** when your words went to Brunch without prepared fields. Expand a prepared brief to see **Prepared from what you said** and its right-aligned fields. **Still open** marks a detail that was not extracted; that placeholder is not sent as a fact.

Brunch work, reasoning, and tools use compact inline disclosures. Expand **Thought for Ns** to read the reasoning heading and details; expand the tool group to inspect its indented rows. Keyboard focus uses Petrinaut's blue outline.

While a response is streaming you can:

- Expand the work disclosure to watch reasoning and tool operations. The working label shimmers while active. Brunch Chat opens streaming reasoning; you can close it without interrupting the response.
- Expand **Used N tools** to inspect chronological tool rows, each with its name, duration and status dot: amber pending, green completed, red error, or a grey dash for a cancelled call or one with no result. Expand a row to read its arguments and result. **Preparing…** means streamed arguments are arriving; **Running…** means execution is pending. Interactive questions remain available for your answer.
- Press **Stop AI response** (the send button turns into a stop icon) to halt the current response. The button dims until the response has stopped, and you can press it again meanwhile. Brunch requests a durable stop before cancelling its local stream. Stop also withholds browser tools that have not started. Brunch returns browser results within the active reply rather than requiring a second message. Already-applied changes are not rolled back. If a browser result is lost after a change may have happened, its outcome is unknown and the assistant does not automatically retry it. A silently disconnected browser is detected after a bounded liveness wait, not immediately.
- Type your next message in the composer, and send it once the current response ends.

The assistant's compilation check runs against the current model, even when its diagnostics are unchanged from the previous check. If you edit the model during that check, the result asks for another check instead of claiming the new version compiles. Compilation checks do not establish simulation correctness.

The application embedding Petrinaut may place an additional control beside the message box. For example, a host can offer another way to enter finalized text. Text submitted by that control behaves like text sent with the keyboard: it joins the same conversation and, when an inline question is waiting for an answer, completes that question rather than starting an unrelated message. A host can explicitly submit a separate message instead when the text is a correction or other follow-up that must not answer the pending question.
In Brunch, what you have selected in the editor goes with each message you send, so "this" or "these" in your message means the selection. Ask why it is modelled as it is, or ask for a change to it, without naming it. While something is selected, **Asking about** above the composer names it; its close button clears the selection. Brunch changes only what the request needs and names anything outside the selection it also had to change. If the change would cut the net's flow, for example by removing the only route between two places, Brunch says so and asks before making it.

If an assistant request fails, Petrinaut shows the complete error in a persistent toast rather than adding it to the conversation. Long errors wrap, diagnostic details can be copied, and the toast stays open until you close it. Retry from the composer when the assistant is ready. A response that reaches the model's output limit counts as a failed request: the toast says so, any text written before the limit stays in the conversation, and a tool call the response was still writing is not run.

If a turn ends on a tool result without a reply, the turn ends with a neutral **No reply received** note and the composer is ready. A reply the assistant wrote earlier in the response that ended the turn counts, as when it replies and then records the exchange in the Ledger, even if it had to repair a refused record first. Text written before your editor returned a tool result or before your answer to a question does not. The panel does not retry automatically; send a new message to continue. The note belongs to the current turn: your next message clears it, and it is not saved in the conversation history.

If a failed response leaves a tool call without a recorded result, its row shows **No result — response failed**. The row is neutral and offers no approval or retry controls; the panel does not execute the unanswered call. This does not mean the call never ran, so check the net before asking for the change again. Recorded results stay visible. When the host restores the conversation on reopening, the row keeps this label.

Brunch restores canonical conversation history. Reopening the same assistant shows its settled and stopped turns without resubmitting a message or replaying Voice audio. Spoken user messages remain in the transcript and show the voice-bars icon when their voice origin is retained. Durably aborted assistant entries retain their **Stopped** label even after later completed replies.

Brunch also follows live history. Turns submitted elsewhere then appear in the open conversation without a reload. Your own in-progress response stays in place until the host confirms that its canonical history has caught up. In this mode, tools observed from another participant or restored after reopening are display-only: watching a pending tool does not execute it or resume that turn. Tools emitted in response to your own local submission still execute normally. A pending externally submitted tool needs its originating participant/operator to resolve it; reopening this following panel is not automatic recovery.

The plus button appears in the top right once the conversation contains messages. **New conversation** starts a fresh conversation and resets conversation-only approvals. It preserves the model and the old saved history; it is not a history-deletion action. Reopening the page returns to the new conversation.

### Ledger in Brunch

Select text on a Ledger record and choose **Comment** to write a correction or question. Comments wait under their records until you choose **Send** in the composer, from either tab, or **Discard**. Send includes the wording currently in an open comment editor; **Cancel** restores its previous wording. Empty comments cannot be sent. Brunch reads the batch as its own turn and resolves a comment when it records the change that addresses it. Open comments have a badge on their records.

Comments waiting to be sent belong to the conversation where you wrote them: **New conversation** does not carry them into the new Ledger. Reloading drops unsent comments. If delivery is rejected, the comments remain editable for retry. If delivery cannot be confirmed, **Retry** checks the original batch without submitting it as a new turn; editing and discarding stay unavailable until that admission is settled.

In Brunch construction conversations, the **Ledger** tab shows what Brunch has recorded about your process while **Chat** contains the transcript. As the conversation proceeds, Brunch commits batches of typed entries: the parts of your process, claims about them, checks it still owes, and reflections on what it changed or ran. The Ledger is append-only: each commit adds to it, and no commit is removed. A correction to a claim is a new claim that supersedes the earlier one, which stays visible, struck through; an update to a part of your process replaces how that part is described. Ledger fills in as each commit is recorded, without covering the canvas or opening another panel, and says **Nothing is recorded in the Ledger yet.** before the first.

Ledger groups the parts of your process by section and kind, each with its origin and status and, beneath it, the claims about it that stand. Beneath each claim are the earlier claims it replaced: struck through if it superseded them, and not if it reconciled them. **Open questions** follow: what matters but is not settled yet, accounts that disagree, and claims marked stale because they rest on a claim that does not stand. These are listed only there, not under the parts they concern. Checks still owed, checks met with the reflection that met each, and anything excluded from the model come last. Ledger does not label records with their internal IDs, though Brunch's own wording may mention one.

Select something on the canvas and Ledger explains it: the reflections in which Brunch said why that element is modelled as it is, the claims they rest on, and the opening of your messages those came from. A reflection on a transition also explains its arcs, one on a type its elements, and one on a component what the component contains; Ledger then says which element the reflection names. The records behind the selection are highlighted in the Ledger. When Brunch changed the element again after those reflections and none recorded since names it, Ledger also quotes the opening of each message it made those changes in answer to and says no reasoning was recorded for them. When no reflection names the selected element, Ledger quotes the opening of the message Brunch last changed it in answer to and says no reasoning was recorded for it, or, when Brunch never changed it, says only that it recorded no reasoning for it. This works before the first commit too. **Show Brunch's reflections** gives how many reflections the Ledger holds and how many the latest turn added, and lists each reflection under the parts of your process it concerns, or in a last section of its own when it concerns only the net, with **Show in net** to select the elements it names.

Each commit to the Ledger made while Chat is selected or the panel is closed adds to Ledger's badge. Net changes do not, since they add nothing to read there. You can read Ledger while continuing to type in the same composer, then switch to Chat to inspect the reply; if a response completes, errors, or is stopped while Ledger is visible, Chat receives an activity dot. Closing and reopening the assistant retains the selected tab for that mounted conversation.

In Chat, each commit appears as **Recorded in the Ledger**. A commit that cannot be recorded, for example because it refers to an entry that does not exist, records nothing and appears as **Ledger commit needs correction**; expand it to read the reason. Brunch is asked to repair a refused commit before moving on. The Ledger has no revisions, so it shows no warnings about newer or older versions.

Brunch changes the net only from a current view of it. If you edit the net yourself, Brunch's next change is refused as stale before it touches the document: its tool row shows an error saying the document changed by other means. Brunch is told to read the net again before retrying the change. A change is refused the same way when Brunch's earlier view of the net is no longer in its context, for example late in a long conversation.

### Spoken turns

Your finalized words, extracted brief and Brunch's answer are saved in the
conversation. Spoken captions and the original-word display are also retained
as local annotations in this browser for the most recent 100 voice turns; those
annotations are not synchronized to another device. Clearing browser storage
removes the annotations without deleting the words saved in Brunch's history.
Reopening never replays speech.

## What the assistant can do

The assistant has tools for inspecting and modifying the current net. Expand the work disclosure and its tool group to see one row per call. A failed tool row exposes its error in the expanded result rather than only in a hover tooltip:

- **Pending tools** (amber dot) -- distinguish unfinished work from completed results. A mutation title names the requested action, such as "Remove scenario …", until a successful result confirms it. A call without a result keeps that wording.
- **Read tools** (neutral, expandable) –– for checking the current net state and active Petrinaut extensions at any point, for compilation errors, and for reading the user guide.
- **Applied mutation tools** (completed status dot) -- a successful result turns the title into a confirmation: "Added place X", "Updated transition Y", "Removed scenario Baseline", and so on. Successive tools remain visible as individual chronological rows. The status colour reports completion or failure, not whether a mutation added, updated, or deleted an entity.
- **Not applied** (neutral summary) -- a completed tool that explicitly reports no change shows its actual reason rather than a successful summary of the requested edit. This includes blocked, declined, unchanged, and host-refused mutations. A completed status dot indicates execution finished, not that a mutation was applied. A host can instead show a compact correctable refusal whose detailed reason stays collapsed. Execution errors show a red dot and the error.
- **`setNetTitle`** -- renames the net when the host supplies title editing.
- **Auto-layout** -- rearranges places and transitions on the canvas. The canonical `applyAutoLayout` tool asks via **Allow** / **Deny** when its `askUserFirst` input is `true`; with `false` it runs without that prompt. In Brunch with a net open, the prompt is Brunch's own approval card, and **Deny** tells the agent that nothing changed; elsewhere the built-in prompt asks instead. Under Brunch a layout runs without asking only on a net the agent built from empty in this page session that nothing else has changed since, including node positions, descriptions and colours; otherwise the prompt shows, whatever the agent asks for. A net that had places, transitions or component instances before the agent's first change asks, and so does any net after you change it in any way, moving a node or editing a description included, deny or stop a layout, or reload the page. HASH's `petrinaut_layout_auto` tool applies layout immediately, as one undo step. Outside Brunch, confirmation is not inferred from whether you arranged the net yourself.
- **Host-specific questions and actions** -- an application embedding Petrinaut
  may add interactive widgets. For example, an elicitation assistant can ask a
  structured question inline and continue after you submit the answer. The
  control stays visible as a read-only record of your submitted value. During
  elicitation, inline sweep cards may also list the facts captured so far,
  whether earlier facts were superseded or retracted, and any requirements that
  still prevent completion.

Clicking a mutation card usually selects the entity it touched (place, transition, scenario, metric, etc.) so you can inspect what changed.

An embedding application can check its live document immediately before and after a mutation, or refuse the change if the document no longer matches the request. A refusal leaves the document unchanged; an execution error remains attached to the matching tool call. These optional host checks do not change read-only restrictions or Stop behaviour. They do not cover title changes or auto-layout commands.

### Document titles

Title editing is a host capability. When the embedding application supplies `setTitle`, Petrinaut shows the editable title control. Without `setTitle`, the supplied title is read-only. Calling `setNetTitle` without title editing reports that no change was applied because the host does not provide a title setter.

The Petrinaut website's local documents supply title editing. HASH exposes the corresponding `petrinaut_set_net_title` tool; it reports a refusal without a title setter or while read-only.

After applying changes, the assistant may automatically check TypeScript compile diagnostics (you'll see a **Checked net compilation errors** card) and fix problems on its own before continuing.

## Experiments from chat

When your host enables experiment tools, ask the assistant to run a saved
[scenario](../../../../../petrinaut/docs/scenarios.md) and measure one or more saved metrics.
For example: "Run 100 simulations of this scenario and show the completed
orders metric." The assistant can also search numeric scenario parameter
ranges to minimize or maximize a metric.

The experiment appears in a blue simulation card or a purple optimization card,
with its status, run count, progress and results. Select **View
experiment** to inspect metric distributions in the Experiments panel. The
heatmap shows how values spread across runs; click a time step to see its
histogram. Select **Cancel**
to stop its work. The assistant receives the
result when the requested work finishes; an optimization includes the final
runs at its best parameter values.

While an AI experiment runs, its compute-changing controls are locked. You
can inspect its charts or cancel it. After completion you can explore its
parameters again; the result already recorded in chat stays unchanged.
Experiments run in your current browser session, so keep the page open until
they finish. See [Experiments](../../../../../petrinaut/docs/experiments.md#experiments-created-by-the-assistant).

A request with no saved result and no active run shows **Not running**.
Ask the assistant to run a new experiment. **Cancel** is available only for
experiments running in this panel.

### Brunch-drafted experiments

With an open document bound, Brunch offers experiment drafts in both the Petrinaut website and HASH. It can propose an experiment when your modelling conversation establishes a decision, objective, parameter range, operating regime and horizon. The card says **Drafted — not run · not saved with the document**. Review its settings, declarations and unsupported restrictions, then choose **Run** or **Dismiss**. Brunch can continue the conversation while the card waits; drafting never starts execution.

An unsupported hard restriction disables **Run**. A metric labelled
**reported, not enforced** only measures a condition; it does not enforce it.
If you explicitly accept a reporting-only exploration, ask Brunch for a revised
proposal. When the model changes after drafting, the card shows the changed
model sections for review and requires confirmation before running.

A later proposal replaces the earlier draft in that editor. Drafts are not
saved with the document and must be drafted again after a reload or reopening
the editor. A prepared draft stays in chat without a **Simulate** badge or
active indicator. Choosing **Run** starts execution and uses the normal
**1 active** indicator; when it completes, that indicator
disappears and the result remains under **Simulate → Experiments**.

**Dismiss** retains the proposal as a **Dismissed** record. After **Run**, the
draft is replaced in place by the same blue simulation or purple optimization
card used by the built-in assistant: **Validating**, steps and runs, then
**Finished** with metrics. **Cancel**
leaves a **Cancelled** record. A failed run offers **Retry run**; model changes
still require review before retrying. Drafting and starting a run keep your
current tab selected; choose **View experiment** to open its results while the
experiment is still available.

Completed local results are sent to Brunch as a new message in the originating
conversation when it is ready, without clearing your unsent draft. Brunch can
then interpret them in a new answer. A stopped response is not automatically
resumed. If submitting the result fails, choose **Retry result summary**.
The local run is not retained after reloading the session; the submitted result
message follows the host's conversation-history policy.

## Read-only behaviour

Whether the assistant can change the net depends on the editor state:

- **Application marks the document read-only (e.g. you don't have permissions)** -- no mutations at all.
- **Simulation running, paused, or completed** -- the same rule applies (reset the simulation to mutate the structure again).

The composer stays open in all of these cases, so you can still ask questions, request a review, or have the assistant read documentation -- it just won't be able to write changes back until you reset.

## Diagnostics integration

The assistant can request a fresh TypeScript check of the current net and
use the returned errors to revise its code. An unchanged set of errors still
counts as a completed check. If checking fails, the assistant receives an
error. Experiment creation also checks its selected
scenario and metrics before running. The bottom **Diagnostics** tab continues
to show diagnostics for the code you are editing.

## Host configuration

The host controls whether Brunch is available and which additional composer controls appear. Brunch's shared integration binds the open document to a durable Flue conversation and follows its history. HASH disables Custom words and Interview length controls; the Petrinaut website offers those optional features. Read-only documents and the simulate-mode restrictions described above still apply.

A host may place its assistant provider and Voice availability controls under
**User settings → Labs**. Petrinaut displays that host-provided content after
its built-in Labs groups; the host defines and saves those choices.
