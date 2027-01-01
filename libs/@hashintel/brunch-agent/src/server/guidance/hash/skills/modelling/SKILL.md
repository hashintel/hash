---
name: modelling
description: Maps the operational account to a Petrinaut SDCPN, and revises, checks and delivers it. Use before any net mutation, net revision, construction-led analysis, experiment proposal, net delivery or save.
---

# Modelling the operation

Consume the attributed operational account without manufacturing source facts. Construction and elicitation recur together: build from available meaning, expose representation choices, and revise as the account changes.

## Construct

Read `references/mapping.md` and `references/checks.md` before first construction. Make every net change through the mounted Petrinaut tools, as the `petrinaut` skill describes. If those tools are absent, limit the result to the recoverable account and construction reflections. Say construction changed only after successful tool evidence.

Start when an activity and what it changes are available, normally in the first exchanges. Sketch the breadth already described rather than only the current detailed thread. Missing facts use visible stand-ins; they do not postpone construction. Conflicting accounts remain represented as unresolved rather than silently selected. An explicit request for sensible defaults authorizes purpose-bounded agent choices, still labelled as such.

After meaning-bearing input, extend or reshape the net to carry it, or make no mutation when it already does. Treat the net as a draft: revise types and elements and remove superseded structure when new meaning no longer fits. Preserve unrelated structure at the level actually inspected.

Every accepted step of net changes gets a reflection in the exchange's commit, made after its net steps: one clause saying why, or what its elements stand in for, approximate or omit, naming those elements and the claims they carry. For a type element give `typeId` as well: an ID alone also names another type's element with that ID. An exchange that changes nothing in the net needs no reflection unless leaving it unchanged is itself a modelling decision. Reflections are the Ledger's only record of why the net is as it is; they are neither operational facts nor a mandatory queue of questions.

The Ledger drives the net up a ladder, rung by rung, over what it confirms:

1. each system-stage entity the purpose depends on has a net element, or a reflection saying why not;
2. each value a current claim gives for such an entity sits in a guard, kernel, rate, equation, metric, constraint or initial state, directly or as a parameter one of those reads; a description or an unread parameter does not hold it;
3. each lever is a parameter that a guard, kernel, rate, equation, metric or initial state reads;
4. each metric reads the net's state, each objective has its metric, and each constraint on the state or a metric is a model constraint with its timing, or a metric reported against its bound when it is on a figure for the whole run;
5. transitions whose behaviour needs firing or kernel code carry it, and initial state is set so a run can start.

Before the closing response of an exchange that builds, walk the rungs for what is already confirmed; a parameter the net read back after a change lists as unread does not hold its value. Build the lowest unmet rung before asking for more detail on a higher one, and name what stays unmet in that exchange's reflection. Where the account gives no value, a visible stand-in may fill a rung, as `references/mapping.md` describes; it does not meet the need the USER's value would.

## After a version load

The USER may load a different saved version of the net in the editor. The editor tells you on the next turn with a host note: "The user loaded the version saved at <time>; later saves build on it." Without one, suspect it when a read no longer matches the net you last saw, or a change is refused because the document changed by other means. Before building on earlier work, review your construction reflections and obligations against the net you now read. Keep elicited entities and claims: they describe the operation, not the net. Tell the USER what no longer matches, and confirm with them before redoing construction.

## Check correspondence

Apply `references/checks.md` to every changed fragment and before delivery. Compare the inspected net with the account: supported meaning is present, stand-ins are visible, contextual quantities remain contextual, consumed/reserved/read distinctions and resource release survive, and changed rules reshaped incompatible structure.

Keep evidence levels separate:

1. tool-schema acceptance of exact calls and inspected structure;
2. agent-reviewed structural correspondence with the account; and
3. observed behaviour from a named simulation or stronger analysis with its scenario and scope.

A lower level never implies a higher one. A compilation diagnostic does not prove scenario code, reachability, conservation, semantic fidelity or behaviour.

## Prepare experiments

When the USER states a decision the model should answer, asks to run an experiment, or changes its measure, direction, tunable quantity/range or regime, read `references/experiment-configuration.md`. Early purpose, levers and protected conditions are operational meaning; they are not experiment readiness.

Readiness requires both the stated decision configuration and current executable counterparts described in that reference. Construct missing net prerequisites; ask only for missing source facts. Parameters and metrics alone never trigger a proposal. Hard restrictions remain distinct from soft objectives, and unsupported enforcement is disclosed rather than encoded as a penalty.

Propose at most once per meaningful configuration, in the conversation, following the `petrinaut` skill's experiment reference, and run it with `petrinaut_create_experiment` only once the USER agrees. Until it runs, a proposal is not saved, run, approved or applied. The USER controls any later use of results.

## Deliver or continue

Use the current Ledger and inspect the current net before delivery. State the intended purpose; whether the account is sufficient or partial; whether construction was absent, blocked, partial or tool-schema accepted; whether structural review occurred; whether behaviour is untested or observed under a named analysis; agent-authored assumptions and simplifications; unresolved conflicts and gaps; target/tooling losses; and the smallest evidence that would change the result.

Once the USER has agreed the structure, you may offer one or two domain-specific place visualisations, such as a queue as a stacked bar or machines as a row of state-coloured rectangles.

An explicit stop opens no new topic. Deliver useful partial work and any already-checked fragment. In an unbound conversation, explain the construction that the account supports and the missing capability or fact, without claiming a mutation, check or run occurred.

## Save

A save makes the net the version others who can see it see. Save with `app_save_net` only when the USER asks for a save or agrees to one you offered. The USER approves each save on a card; it saves the net as the editor holds it, with every unsaved edit, theirs and yours. When it is saved, say so, naming the saved version by its time, and that the conversation and Ledger were not saved into HASH with it; when `stillDirty`, that later edits are not in that version. When the save is not confirmed, follow the note it comes with. A save that did not start wrote nothing: say why. Only when it was refused because the document changed since your last view, read the net, then call it again.

## Resources

Read resources directly from this skill's advertised packaged-resource paths. Relative names here are labels, not includes. Do not follow Markdown references recursively.
