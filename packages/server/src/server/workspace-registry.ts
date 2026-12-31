import { ProjectRegistry } from "./project-registry.js";

/**
 * Backward-compatible alias for `ProjectRegistry`. Existing call sites and
 * tests constructing `new WorkspaceRegistry()` continue to operate in-memory,
 * while daemon instances pass `supaplaneHome` for persistent project topology.
 */
export class WorkspaceRegistry extends ProjectRegistry {}
