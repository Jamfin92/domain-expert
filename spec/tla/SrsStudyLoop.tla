---- MODULE SrsStudyLoop ----
EXTENDS Naturals

CONSTANTS AllowSelectSuspended

VARIABLES
  cardState,
  reps,
  lapses,
  suspended,
  storedHash,
  currentHash,
  diskState,
  lastSelected

vars == <<cardState, reps, lapses, suspended, storedHash, currentHash, diskState, lastSelected>>

Hashes == {0, 1, 2}

TypeOK ==
  /\ cardState \in {"new", "learning", "review", "relearning"}
  /\ reps \in 0..4
  /\ lapses \in 0..4
  /\ suspended \in BOOLEAN
  /\ storedHash \in Hashes
  /\ currentHash \in {1, 2}
  /\ diskState \in {"new", "learning", "review", "relearning"}
  /\ lastSelected \in {"none", "active", "suspended"}

Init ==
  /\ cardState = "new"
  /\ reps = 0
  /\ lapses = 0
  /\ suspended = FALSE
  /\ storedHash = 0
  /\ currentHash = 1
  /\ diskState = "new"
  /\ lastSelected = "none"

Drifted ==
  reps > 0 /\ storedHash /= 0 /\ storedHash /= currentHash

NextStateFor(st, r) ==
  IF st = "new" THEN (IF r = 4 THEN "review" ELSE "learning")
  ELSE IF st = "review" THEN (IF r = 1 THEN "relearning" ELSE "review")
  ELSE (IF r >= 3 THEN "review" ELSE st)

Review(r) ==
  /\ r \in 1..4
  /\ ~suspended
  /\ reps < 4
  /\ LET ns == NextStateFor(cardState, r) IN
     /\ cardState' = ns
     /\ diskState' = ns
     /\ reps' = reps + 1
     /\ lapses' = IF cardState = "review" /\ r = 1 THEN lapses + 1 ELSE lapses
     /\ storedHash' = currentHash
     /\ lastSelected' = "active"
     /\ UNCHANGED <<suspended, currentHash>>

ToggleSuspend(flag) ==
  /\ flag \in BOOLEAN
  /\ suspended' = flag
  /\ lastSelected' = IF flag /\ AllowSelectSuspended THEN "suspended" ELSE "none"
  /\ UNCHANGED <<cardState, reps, lapses, storedHash, currentHash, diskState>>

RepoMutate(h) ==
  /\ h \in {1, 2}
  /\ currentHash' = h
  /\ UNCHANGED <<cardState, reps, lapses, suspended, storedHash, diskState, lastSelected>>

Next ==
  \/ \E r \in 1..4 : Review(r)
  \/ \E f \in BOOLEAN : ToggleSuspend(f)
  \/ \E h \in {1, 2} : RepoMutate(h)

Spec == Init /\ [][Next]_vars

NewStateMatchesZeroReps ==
  (cardState = "new") <=> (reps = 0)

LapsesBoundedByReps ==
  lapses <= reps

SuspendedNeverSelected ==
  lastSelected /= "suspended"

MemDiskCoherence ==
  cardState = diskState

DriftedClearedOnReview ==
  (lastSelected = "active" /\ storedHash = currentHash) \/ Drifted \/ reps = 0

====
