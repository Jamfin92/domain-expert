import { EXTRACTOR_VERSION } from "@psq/extract";
import { graphDigestOf, repoHeadOf, type RepoHead } from "@psq/explain";
import type { Route } from "@psq/schema";
import type { OpenRepo } from "../../server/src/workspace.js";

// The pure helpers moved to `@psq/explain` (the single definition); they are
// re-exported here so every existing import from this module keeps working.
export {
  cmp, cap, cite, methodKey, segmentOf, canonicalGraphJson, graphDigestOf, repoHeadOf, headLabel,
  LIMITS, withLimit, blindSpots,
  type RepoHead, type LimitId,
} from "@psq/explain";

export const handlerOf = (r: Route): Route["handler"] => r.handler;

// ---------------------------------------------------------------------------
// Identity: which snapshot an answer was read from. Needs `OpenRepo`, so it
// stays in the adapter.


export interface Identity {
  repoHead: RepoHead | null;
  extractorVersion: number;
  graphDigest: string;
  sourceFingerprint: string;
}

// Keyed by the OpenRepo object: every `Workspace.open` makes a new one, so this
// is computed once per open and never outlives the graph it describes.
const identities = new WeakMap<OpenRepo, Identity>();

export function identityOf(repo: OpenRepo): Identity {
  let id = identities.get(repo);
  if (!id) {
    id = {
      repoHead: repoHeadOf(repo.path),
      extractorVersion: EXTRACTOR_VERSION,
      graphDigest: graphDigestOf(repo.graph),
      sourceFingerprint: repo.sourceFingerprint,
    };
    identities.set(repo, id);
  }
  return id;
}
