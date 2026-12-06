---- MODULE QuizGradeSandbox ----
EXTENDS Naturals

CONSTANTS LeakAnswerBeforeSubmit

VARIABLES
  repoOpen,
  dbState,
  dbWritesAfterLock,
  sessionActive,
  answered,
  revealed

vars == <<repoOpen, dbState, dbWritesAfterLock, sessionActive, answered, revealed>>

QIds == {1, 2}

TypeOK ==
  /\ repoOpen \in BOOLEAN
  /\ dbState \in {"uninit", "lockedRO", "closed"}
  /\ dbWritesAfterLock \in 0..2
  /\ sessionActive \in BOOLEAN
  /\ answered \subseteq QIds
  /\ revealed \subseteq QIds

Init ==
  /\ repoOpen = FALSE
  /\ dbState = "uninit"
  /\ dbWritesAfterLock = 0
  /\ sessionActive = FALSE
  /\ answered = {}
  /\ revealed = {}

OpenRepo ==
  /\ repoOpen' = TRUE
  /\ dbState' = "lockedRO"
  /\ dbWritesAfterLock' = 0
  /\ sessionActive' = FALSE
  /\ answered' = {}
  /\ revealed' = {}

StartQuiz ==
  /\ repoOpen = TRUE
  /\ dbState = "lockedRO"
  /\ sessionActive' = TRUE
  /\ answered' = {}
  /\ revealed' = IF LeakAnswerBeforeSubmit THEN {1} ELSE {}
  /\ UNCHANGED <<repoOpen, dbState, dbWritesAfterLock>>

AnswerQuestion(q) ==
  /\ repoOpen = TRUE
  /\ dbState = "lockedRO"
  /\ sessionActive = TRUE
  /\ q \in QIds
  /\ q \notin answered
  /\ answered' = answered \cup {q}
  /\ revealed' = revealed \cup {q}
  /\ UNCHANGED <<repoOpen, dbState, dbWritesAfterLock, sessionActive>>

CloseRepo ==
  /\ repoOpen = TRUE
  /\ repoOpen' = FALSE
  /\ dbState' = "closed"
  /\ sessionActive' = FALSE
  /\ answered' = {}
  /\ revealed' = {}
  /\ UNCHANGED <<dbWritesAfterLock>>

Next ==
  \/ OpenRepo
  \/ StartQuiz
  \/ \E q \in QIds : AnswerQuestion(q)
  \/ CloseRepo

Spec == Init /\ [][Next]_vars

SandboxReadOnly ==
  dbState = "lockedRO" => dbWritesAfterLock = 0

AnswerSecrecy ==
  revealed = answered

SessionRequiresOpenRepo ==
  sessionActive => (repoOpen = TRUE /\ dbState = "lockedRO")

====
