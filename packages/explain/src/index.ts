/**
 * `@psq/explain`: the text renderers every psq shell shares (the MCP tools,
 * the CLI). Pure over `EntityGraph`; no Workspace, no server, no MCP SDK.
 */
export {
  cmp, cap, cite, methodKey, segmentOf, canonicalGraphJson, graphDigestOf, repoHeadOf, headLabel,
  LIMITS, withLimit, blindSpots, repoNameOf, identityFor,
  type RepoHead, type LimitId, type RenderIdentity,
} from "./common.js";
export { INSTRUCTION, provenanceLine } from "./provenance.js";
export { rawRoute, findFlow, type FlowTarget } from "./flow.js";
export { repoGaps, areaKeysOf, checkArea, type RepoGaps } from "./gaps.js";
export {
  renderWalkthrough, WALKTHROUGH_BUDGET, HOW_TO_READ,
  type WalkthroughArgs, type WalkthroughInput,
} from "./walkthrough.js";
