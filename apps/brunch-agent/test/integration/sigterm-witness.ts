/**
 * Preloaded into every Node process of the service chain under test through
 * `NODE_OPTIONS=--import`. It appends one line per SIGTERM a process receives
 * to `SIGTERM_WITNESS_LOG`, naming the process, and leaves the process's
 * response to the signal as it was: when no other listener remains to handle
 * it, the witness steps aside and re-raises it, so the default exit happens.
 */
import { appendFileSync } from "node:fs";

const log = process.env.SIGTERM_WITNESS_LOG;

if (log) {
  const witness = () => {
    appendFileSync(
      log,
      `${JSON.stringify({ pid: process.pid, argv: process.argv.slice(1) })}\n`,
    );
    if (process.listenerCount("SIGTERM") === 1) {
      process.off("SIGTERM", witness);
      process.kill(process.pid, "SIGTERM");
    }
  };
  process.on("SIGTERM", witness);
}
