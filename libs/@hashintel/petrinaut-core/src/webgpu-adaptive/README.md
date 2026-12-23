---
layer: core.webgpu-adaptive
role: The WebGPU adaptive simulator, which moves each run of an experiment from firing to firing on the GPU, as the JS adaptive simulator does on the CPU
---

The WebGPU adaptive simulator is the event-driven engine on the GPU. It reuses the WebGPU backend of `webgpu/` whole (device, runner, state layout, firing plans, metrics) and replaces one thing: what a run does inside a frame. Everything that belongs to this simulator alone is in this folder.

| File                             | What it holds                                                                       |
| -------------------------------- | ----------------------------------------------------------------------------------- |
| `webgpu-adaptive-simulator.ts`   | The id, the manifest and the registration a host puts in its simulator registry     |
| `webgpu-adaptive-support.ts`     | `webGpuAdaptiveRefusal`: why the simulator cannot run a net, from the net alone     |
| `webgpu-adaptive-backend.ts`     | `createWebGpuAdaptiveExperimentBackend`: the WebGPU backend with this stepping      |
| `webgpu-adaptive-compilation.ts` | `webGpuAdaptiveCompilationRefusal`: why it cannot run a net, from its compiled code |
| `event-stepping.ts`              | `eventStepping`: the frame body, the run's clock and its registers                  |
| `threefry.ts`                    | The generator, as WGSL for the shader and as a function for the host and tests      |

The first two are free of the shader generator, so the main entry of the package exports them. The backend and the refusal from compiled code are exported from the `./webgpu` entry, which a host loads on demand.

## The seam

`compileNetShader` takes an optional `stepping` (`ShaderStepping` in `webgpu/compile-net-shader/stepping.ts`). Without one, a frame is one grid step of `dt`: every enabled transition is tested once with the probability `1 - exp(-rate * dt)`, so it fires at most once per step. With `eventStepping`, a frame is one sample period, and inside it each run loops over its own events, as `simulation/steppers/adaptive-stepper.ts` does:

```text
frame f:  sample the runs that have reached row f   (workgroup histogram)
          loop per run, until the run passes row f or its budget is spent:
            rate of every enabled transition, summed
            a predicate that holds        -> fire it now, the first in net order
            wait = -log(1 - u) / total
            wait ends past the sample time -> next row, draw again from there
            else                           -> advance the clock, fire one
                                              transition in proportion to its rate
```

This folder imports `webgpu/`, and `webgpu/` does not import this folder. The shader generator hands the stepping each transition as an enabling condition, a lambda emitter and an effect emitter, so the stepping reads none of the generator's internals.

## How a run advances

- **Clock.** A run stores the row it has to reach next and the seconds it is into the current period, as an f32 that never exceeds the period. Absolute time is never held in f32.
- **Waiting times.** The rates are constant until the next firing, so a wait that ends past the sample time is dropped and drawn again in the next period. The exponential has no memory, which makes the two equivalent. A lambda that calls `Math.random` has no constant rate to draw from, so the stepping refuses it.
- **End of the run.** The frame count rounds the run's length up to whole sample periods. When the end falls between two samples, the last period is as long as what is left (`config.last_period`), so no run fires past the end, and the last sample carries the end time. The JS adaptive simulator stops its runs there too.
- **Outputs.** A firing's additions apply in the event that made them. The grid-stepped shader applies them at the end of the frame instead.
- **Event budget.** A dispatch cannot be interrupted, so the config carries a budget of events per run per dispatch. A run that spends it is late: it keeps its row and its clock, carries on in the next dispatch, and writes the rows it reaches late straight into the global histogram. After the last frame the runner revisits the last row until no run is late. The budget changes how the work is cut and never the result: runs of budget 1, 16 and 2048 give identical histograms. The runner fails a net whose runs are still behind after `MAX_CATCH_UP_EVENTS` further events each, a bound on events for the same reason.
- **Generator.** Threefry 2x32 keyed by the experiment's seed and the run's experiment-wide index, counted by the run's draws. Two runs never share a stream, which the 32-bit PCG state of the grid-stepped shader cannot give past about a million runs.
- **Statuses.** Deadlock is no enabled transition. A run that fires 10 000 times at one instant halts with `GPU_STATUS_STUCK`, and the experiment fails as it does on the CPU.

## What it takes

Timed nets without typed tokens, whose lambdas draw no random number. `webGpuAdaptiveRefusal` gives the reason for a net of another class, to the picker and to the shader generator alike. `webGpuAdaptiveCompilationRefusal` gives the reason found in the net's compiled code, which is the stepping's own when the backend compiles the net. [The WebGPU backend](doc:core.webgpu/gpu-backend) has the measurements against the fixed step.
