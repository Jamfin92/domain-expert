/**
 * Types for the async hybrid human-readable interpretation layer (`@psq/interpret`, M4).
 *
 * Strictly derived commentary over `EntityGraph` + `StudyCard[]` (CLAUDE.md Rule 2).
 * Never mutates ground-truth graph facts or quiz answers (Rule 1).
 */

export type InterpretTier = "deterministic" | "local" | "cloud";
export type InterpretRunState = "idle" | "running" | "done" | "degraded";

export interface ExecutiveBrief {
  summary: string;
  architecture: string;
  hotspots: string[];
  blindSpots: string[];
  citations: string[];
  tier: InterpretTier;
  verified: boolean;
  factHash: string;
  updatedAt: string;
}

export interface AreaGuide {
  key: string;
  label: string;
  overview: string;
  entities: string[];
  routes: string[];
  components: string[];
  citations: string[];
  tier: InterpretTier;
  verified: boolean;
  factHash: string;
}

export interface EntityGuide {
  name: string;
  tableName: string;
  role: string;
  relationships: string;
  driftNote: string | null;
  citations: string[];
  hasInferred: boolean;
  tier: InterpretTier;
  verified: boolean;
  factHash: string;
}

export interface CardGloss {
  cardId: string;
  factHash: string;
  whyItMatters: string;
  mnemonic: string | null;
  citations: string[];
  hasInferred: boolean;
  tier: InterpretTier;
  verified: boolean;
}

export interface RepoGuideStats {
  totalItems: number;
  llmItems: number;
  deterministicFallback: number;
  rejectedCount: number;
}

export interface RepoGuideCache {
  version: 1;
  repoId: string;
  repoName: string;
  graphDigest: string;
  updatedAt: string;
  brief: ExecutiveBrief;
  areas: AreaGuide[];
  entities: Record<string, EntityGuide>;
  cardGlosses: Record<string, CardGloss>;
  stats: RepoGuideStats;
}

export interface InterpretJobStatus {
  state: InterpretRunState;
  tierConfigured: InterpretTier;
  cloudAllowed: boolean;
  completed: number;
  total: number;
  verifiedCount: number;
  rejectedCount: number;
  lastError: string | null;
  updatedAt: string | null;
}

export interface VerificationResult {
  ok: boolean;
  reasons: string[];
}
