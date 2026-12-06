---- MODULE SkillsInfographLesson ----
EXTENDS Naturals

CONSTANTS IgnoreDailyNewCap

VARIABLES
  docHash,
  guideVerified,
  cardHash,
  srsState,
  srsReps,
  srsHash,
  srsSuspended,
  introducedToday,
  lastSelected

vars == <<docHash, guideVerified, cardHash, srsState, srsReps, srsHash, srsSuspended, introducedToday, lastSelected>>

DailyNewCap == 2

TypeOK ==
  /\ docHash \in {1, 2}
  /\ guideVerified \in BOOLEAN
  /\ cardHash \in {1, 2}
  /\ srsState \in {"new", "learning", "review", "relearning"}
  /\ srsReps \in 0..4
  /\ srsHash \in {0, 1, 2}
  /\ srsSuspended \in BOOLEAN
  /\ introducedToday \in 0..3
  /\ lastSelected \in {"none", "due", "new", "suspended"}

Init ==
  /\ docHash = 1
  /\ guideVerified = TRUE
  /\ cardHash = 1
  /\ srsState = "new"
  /\ srsReps = 0
  /\ srsHash = 0
  /\ srsSuspended = FALSE
  /\ introducedToday = 0
  /\ lastSelected = "none"

Drifted ==
  srsReps > 0 /\ srsHash /= 0 /\ srsHash /= cardHash

IntroduceNewCard ==
  /\ ~srsSuspended
  /\ srsState = "new"
  /\ (introducedToday < DailyNewCap \/ IgnoreDailyNewCap = TRUE)
  /\ introducedToday < 3
  /\ srsState' = "learning"
  /\ srsReps' = srsReps + 1
  /\ srsHash' = cardHash
  /\ introducedToday' = introducedToday + 1
  /\ lastSelected' = "new"
  /\ UNCHANGED <<docHash, guideVerified, cardHash, srsSuspended>>

IntroduceAnotherNewCard ==
  /\ (introducedToday < DailyNewCap \/ IgnoreDailyNewCap = TRUE)
  /\ introducedToday < 3
  /\ introducedToday' = introducedToday + 1
  /\ lastSelected' = "new"
  /\ UNCHANGED <<docHash, guideVerified, cardHash, srsState, srsReps, srsHash, srsSuspended>>

ReviewDueOrDrifted ==
  /\ ~srsSuspended
  /\ srsState /= "new"
  /\ srsReps < 4
  /\ srsState' = "review"
  /\ srsReps' = srsReps + 1
  /\ srsHash' = cardHash
  /\ lastSelected' = "due"
  /\ UNCHANGED <<docHash, guideVerified, cardHash, srsSuspended, introducedToday>>

ToggleSuspend(flag) ==
  /\ flag \in BOOLEAN
  /\ srsSuspended' = flag
  /\ lastSelected' = "none"
  /\ UNCHANGED <<docHash, guideVerified, cardHash, srsState, srsReps, srsHash, introducedToday>>

DocEdit(h) ==
  /\ h \in {1, 2}
  /\ docHash' = h
  /\ cardHash' = h
  /\ guideVerified' = TRUE
  /\ UNCHANGED <<srsState, srsReps, srsHash, srsSuspended, introducedToday, lastSelected>>

NewDay ==
  /\ introducedToday' = 0
  /\ lastSelected' = "none"
  /\ UNCHANGED <<docHash, guideVerified, cardHash, srsState, srsReps, srsHash, srsSuspended>>

Next ==
  \/ IntroduceNewCard
  \/ IntroduceAnotherNewCard
  \/ ReviewDueOrDrifted
  \/ \E f \in BOOLEAN : ToggleSuspend(f)
  \/ \E h \in {1, 2} : DocEdit(h)
  \/ NewDay

Spec == Init /\ [][Next]_vars

GuideAlwaysVerified ==
  guideVerified = TRUE

CardDeterministicFromDoc ==
  cardHash = docHash

SuspendedNeverScheduled ==
  lastSelected /= "suspended"

DailyNewCapRespected ==
  introducedToday <= DailyNewCap

====
