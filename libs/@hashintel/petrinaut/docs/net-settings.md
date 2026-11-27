# Net Settings

The **Net Settings** tab is the first tab of the bottom panel in **Edit** mode. It holds what is true of the net as a whole. Each setting is saved with the net and written to its file, and it is the same for the net and every component defined in it.

Net Settings is not where a run is set up. The scenario, the simulator and its parameters are in [Simulation Settings](simulation.md#simulation-settings), and they belong to the session, not to the net.

## Time unit

**Time unit** says what one unit of the net's time stands for: **Seconds**, **Minutes**, **Hours**, **Days**, **Weeks**, **Months** or **Years**. A net that names no unit is in seconds. The line under the picker spells out what a rate means in the unit picked.

[Time unit](simulation.md#time-unit) in the simulation guide describes what the unit changes on screen, and what it leaves as it is.

The picker is disabled where the net cannot be edited, and while a simulation exists. Reset the simulation to change the unit.

An [untimed net](simulation.md#timed-and-untimed-nets) can still name its unit. The tab says that the unit is not used yet: it applies once a transition has a stochastic rate or a place has dynamics.
