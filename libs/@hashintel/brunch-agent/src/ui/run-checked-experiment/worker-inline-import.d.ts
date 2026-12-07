/**
 * The check's worker is imported with Vite's `?worker&inline` suffix. This
 * declares that one form for hosts that type-check this library's source
 * without Vite's client types, as HASH's frontend does.
 */
declare module "*.worker.ts?worker&inline" {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}
