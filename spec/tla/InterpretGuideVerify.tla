---- MODULE InterpretGuideVerify ----
EXTENDS Naturals

CONSTANTS BypassVerifierGate

VARIABLES
  jobState,
  activeJob,
  localOnly,
  itemTier,
  itemVerified,
  itemHash,
  graphHash,
  diskTier,
  diskVerified

vars == <<jobState, activeJob, localOnly, itemTier, itemVerified, itemHash, graphHash, diskTier, diskVerified>>

TypeOK ==
  /\ jobState \in {"idle", "running", "done", "degraded"}
  /\ activeJob \in BOOLEAN
  /\ localOnly \in BOOLEAN
  /\ itemTier \in {"deterministic", "local", "cloud"}
  /\ itemVerified \in BOOLEAN
  /\ itemHash \in {1, 2}
  /\ graphHash \in {1, 2}
  /\ diskTier \in {"none", "deterministic", "local", "cloud"}
  /\ diskVerified \in BOOLEAN

Init ==
  /\ jobState = "idle"
  /\ activeJob = FALSE
  /\ localOnly \in BOOLEAN
  /\ itemTier = "deterministic"
  /\ itemVerified = TRUE
  /\ itemHash = 1
  /\ graphHash = 1
  /\ diskTier = "none"
  /\ diskVerified = TRUE

StartRun ==
  /\ ~activeJob
  /\ activeJob' = TRUE
  /\ jobState' = "running"
  /\ UNCHANGED <<localOnly, itemTier, itemVerified, itemHash, graphHash, diskTier, diskVerified>>

AcceptVerifiedDraft(t) ==
  /\ activeJob = TRUE
  /\ t \in {"local", "cloud"}
  /\ (t = "cloud" => ~localOnly)
  /\ itemTier' = t
  /\ itemVerified' = TRUE
  /\ itemHash' = graphHash
  /\ UNCHANGED <<jobState, activeJob, localOnly, graphHash, diskTier, diskVerified>>

AcceptUnverifiedBug ==
  /\ activeJob = TRUE
  /\ BypassVerifierGate = TRUE
  /\ itemTier' = "local"
  /\ itemVerified' = FALSE
  /\ itemHash' = graphHash
  /\ UNCHANGED <<jobState, activeJob, localOnly, graphHash, diskTier, diskVerified>>

FinishRun ==
  /\ activeJob = TRUE
  /\ activeJob' = FALSE
  /\ jobState' = "done"
  /\ diskTier' = itemTier
  /\ diskVerified' = itemVerified
  /\ UNCHANGED <<localOnly, itemTier, itemVerified, itemHash, graphHash>>

DegradeRun ==
  /\ activeJob = TRUE
  /\ activeJob' = FALSE
  /\ jobState' = "degraded"
  /\ diskTier' = itemTier
  /\ diskVerified' = itemVerified
  /\ UNCHANGED <<localOnly, itemTier, itemVerified, itemHash, graphHash>>

GraphChange(h) ==
  /\ ~activeJob
  /\ h \in {1, 2}
  /\ graphHash' = h
  /\ itemTier' = IF h /= itemHash THEN "deterministic" ELSE itemTier
  /\ itemVerified' = TRUE
  /\ itemHash' = h
  /\ UNCHANGED <<jobState, activeJob, localOnly, diskTier, diskVerified>>

Next ==
  \/ StartRun
  \/ \E t \in {"local", "cloud"} : AcceptVerifiedDraft(t)
  \/ AcceptUnverifiedBug
  \/ FinishRun
  \/ DegradeRun
  \/ \E h \in {1, 2} : GraphChange(h)

Spec == Init /\ [][Next]_vars

LlmRequiresVerification ==
  (itemTier \in {"local", "cloud"}) => (itemVerified = TRUE)

DiskLlmRequiresVerification ==
  (diskTier \in {"local", "cloud"}) => (diskVerified = TRUE)

LocalOnlyForbidsCloud ==
  localOnly => (itemTier /= "cloud" /\ diskTier /= "cloud")

SingleFlightConsistency ==
  (~activeJob) => (jobState /= "running")

====
