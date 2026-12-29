# Petrinaut User Guide

Petrinaut is a visual editor for [Petri nets](https://en.wikipedia.org/wiki/Petri_net).

It lets you build, configure, and simulate Petri nets. It has support for various extensions including typed tokens (colours), continuous dynamics, and stochastic transitions.

## Live site

Petrinaut is available at [demo.petrinaut.org](https://demo.petrinaut.org).

The live site saves nets in your browser, and a net open in two tabs stays the same in both as you edit. Export and import nets as YAML or JSON files to move them between devices and browsers.

If you made nets on the live site before it saved them this way, it offers to import them when you open it. The nets you leave stay in your browser, and [demo.petrinaut.org/import](https://demo.petrinaut.org/import) offers them again.

## Concepts

A quick map of the things you'll encounter:

- **Net** -- the document you're editing: places, transitions, arcs, types, parameters, differential equations.
- **Scenario** -- a saved, named configuration for running the net (initial markings, scenario parameters, parameter overrides). Optional.
- **Metric** -- a built-in or user-authored expression over simulation state that gives a number to plot on the Timeline.
- **Constraint** -- a condition the model is meant to keep, written over its places, parameters and metrics.
- **Experiment** -- a Monte Carlo batch: many independent simulation runs of the current net, optionally against one scenario, aggregated as distributions over time.
- **Parameter sweep** -- an experiment over intervals of scenario parameters,
  whose sliders the in-browser optimizer can drive to maximize or minimize one metric.

Petrinaut has three global modes in the top bar, though **Actual** is only enabled when the host application provides a live execution source:

- **Edit** -- Canvas and Definitions views for editing the same net, plus single-run simulation playback on Canvas.
- **Simulate** -- a separate management surface for scenarios and experiments.
- **Actual** -- a read-only view of an execution supplied by the host application.

## Contents

- [Drawing a Net](drawing-a-net.md) -- Top bar, Canvas and Definitions views, sidebars, adding nodes and connecting arcs, selection, keyboard shortcuts, import/export, auto-layout.
- [Petri Net Extensions](petri-net-extensions.md) -- Types, dynamics, transition kernels, firing rules, read/inhibitor arcs, as well as parameters and state visualizers.
- [Useful Patterns](useful-patterns.md) -- Common modelling techniques, including duration and resource pools.
- [Composition](composition.md) -- Components and instances, ports, and fusing places so they act as one place.
- [Simulation](simulation.md) -- Set initial state, run a single simulation, use the timeline, control playback.
- [Scenarios](scenarios.md) -- Save and switch between named simulation configurations.
- [Ad-hoc Scenarios](ad-hoc-scenarios.md) -- The scenario form: define initial state and parameters inline for one run, or save them as a scenario.
- [Experiments](experiments.md) -- Run Monte Carlo batches and inspect token-count distributions over time.
- [Simulation Panels](simulation-panels.md) -- Open scenarios and experiments beside the main view, expand to fullscreen, and use links and browser history.
- [Actual Mode](actual-mode.md) -- View a live or completed Petri net execution supplied by the host application.
- [Embedded Preview](preview.md) -- Explore a compact, read-only Petri net embedded in a host application.
- [AI Assistant](ai-assistant.md) -- Build, review, and revise nets with text or inline Voice mode.
- [Code Editor](code-editor.md) -- Edit model functions and expand their sections within the Properties Panel.
- [User Settings](visual-settings.md) -- Open preferences from any workspace tab and configure General, Viewport, Plugins, and Labs.
- [Compilation Output](compilation-output.md) -- Inspect how your net's code compiled, and what stops it running on the GPU.
- [Examples](examples.md) -- Walkthrough of the built-in example nets.
