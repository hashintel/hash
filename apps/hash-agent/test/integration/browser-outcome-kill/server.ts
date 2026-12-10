/**
 * A server process of `browser-outcome-kill.test.ts`: the restart-turn
 * proof's server (`serve`), in the role its first argument names.
 */
import { serve } from "../../restart-turn/proof/server";

const [role] = process.argv.slice(2);
if (role === undefined) throw new Error("A server role is required.");
await serve(role);
