import { areasFor } from "@psq/graph";
import type { EntityGraph } from "@psq/schema";

/**
 * Repo-level gaps and the area-key check, defined once so the walkthrough
 * text, the CLI and the HTTP API cannot drift apart. Pure over `EntityGraph`.
 */

export interface RepoGaps {
  /** Non-null when psq read no entities; `reason` is the coverage reason, null when none was recorded. */
  noEntities: { reason: string | null } | null;
  /** No client call and no component: psq read no client code. */
  noClientCode: boolean;
  noRoutes: boolean;
}

export function repoGaps(g: EntityGraph): RepoGaps {
  return {
    noEntities: g.entities.length === 0 ? { reason: g.coverage?.entities.reason ?? null } : null,
    noClientCode: !(g.clientCalls.length > 0 || g.components.length > 0),
    noRoutes: g.routes.length === 0,
  };
}

/** Every `areasFor` area key, in `areasFor` order. */
export function areaKeysOf(g: EntityGraph): string[] {
  return areasFor(g).areas.map((a) => a.key);
}

/** Returns `area` when it is one of the graph's area keys; otherwise throws the walkthrough's error. */
export function checkArea(g: EntityGraph, area: string): string {
  const keys = areaKeysOf(g);
  if (!keys.includes(area)) {
    throw new Error(`No area "${area}". Areas: ${keys.join(", ") || "(none: psq placed no route in an area)"}.`);
  }
  return area;
}
