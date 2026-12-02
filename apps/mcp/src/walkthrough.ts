import { renderWalkthrough as render, type WalkthroughArgs } from "@psq/explain";
import type { Workspace, OpenRepo } from "../../server/src/workspace.js";
import { identityOf } from "./common.js";

/**
 * The `walkthrough` tool's adapter. The renderer lives in `@psq/explain`
 * (the single definition, shared with `psq explain`); this supplies what only
 * the MCP side has: the open repo's identity and the Workspace's display name.
 */

export { HOW_TO_READ, WALKTHROUGH_BUDGET, type WalkthroughArgs } from "@psq/explain";

export function renderWalkthrough(ws: Workspace, repo: OpenRepo, args: WalkthroughArgs = {}): string {
  return render({ graph: repo.graph, name: ws.summarize(repo).name, identity: identityOf(repo) }, args);
}
