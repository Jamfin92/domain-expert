---- MODULE ExplainWalkthroughMcp ----
EXTENDS Naturals, FiniteSets

CONSTANTS SkipCloseOldHandleOnReopen

VARIABLES
  openRepos,
  dbHandles,
  repoDigest,
  cachedDigest,
  lastQueryDigest,
  lastQueryRepo,
  closed

vars == <<openRepos, dbHandles, repoDigest, cachedDigest, lastQueryDigest, lastQueryRepo, closed>>

RepoIds == {1, 2}
Digests == {1, 2}

TypeOK ==
  /\ openRepos \subseteq RepoIds
  /\ dbHandles \in 0..4
  /\ repoDigest \in [RepoIds -> Digests]
  /\ cachedDigest \in [RepoIds -> Digests]
  /\ lastQueryDigest \in 0..2
  /\ lastQueryRepo \in 0..2
  /\ closed \in BOOLEAN

Init ==
  /\ openRepos = {}
  /\ dbHandles = 0
  /\ repoDigest = [r \in RepoIds |-> 1]
  /\ cachedDigest = [r \in RepoIds |-> 1]
  /\ lastQueryDigest = 0
  /\ lastQueryRepo = 0
  /\ closed = FALSE

OpenOrRefresh(r, d) ==
  /\ ~closed
  /\ r \in RepoIds
  /\ d \in Digests
  /\ openRepos' = openRepos \cup {r}
  /\ dbHandles' =
       IF r \in openRepos
         THEN (IF SkipCloseOldHandleOnReopen THEN dbHandles + 1 ELSE dbHandles)
         ELSE dbHandles + 1
  /\ repoDigest' = [repoDigest EXCEPT ![r] = d]
  /\ cachedDigest' = [cachedDigest EXCEPT ![r] = d]
  /\ UNCHANGED <<lastQueryDigest, lastQueryRepo, closed>>

QueryRepo(r) ==
  /\ ~closed
  /\ r \in openRepos
  /\ lastQueryRepo' = r
  /\ lastQueryDigest' = cachedDigest[r]
  /\ UNCHANGED <<openRepos, dbHandles, repoDigest, cachedDigest, closed>>

Shutdown ==
  /\ ~closed
  /\ closed' = TRUE
  /\ openRepos' = {}
  /\ dbHandles' = 0
  /\ lastQueryRepo' = 0
  /\ lastQueryDigest' = 0
  /\ UNCHANGED <<repoDigest, cachedDigest>>

Next ==
  \/ \E r \in RepoIds, d \in Digests : OpenOrRefresh(r, d)
  \/ \E r \in RepoIds : QueryRepo(r)
  \/ Shutdown

Spec == Init /\ [][Next]_vars

NoHandleLeak ==
  dbHandles = Cardinality(openRepos)

SnapshotDigestCoherence ==
  \A r \in openRepos : cachedDigest[r] = repoDigest[r]

ClosedMeansZeroHandles ==
  closed => (openRepos = {} /\ dbHandles = 0)

====
