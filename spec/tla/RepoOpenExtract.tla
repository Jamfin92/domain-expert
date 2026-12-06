---- MODULE RepoOpenExtract ----
EXTENDS Naturals

CONSTANTS AllowUnauthedNonLoopback

VARIABLES
  bootState,
  hostType,
  hasToken,
  memOpen,
  diskEnv,
  dbHandles,
  sessions

vars == <<bootState, hostType, hasToken, memOpen, diskEnv, dbHandles, sessions>>

TypeOK ==
  /\ bootState \in {"init", "refused", "listening", "stopped"}
  /\ hostType \in {"loopback", "nonloopback", "wildcard"}
  /\ hasToken \in BOOLEAN
  /\ memOpen \in BOOLEAN
  /\ diskEnv \in {"none", "stale", "current"}
  /\ dbHandles \in 0..2
  /\ sessions \in 0..2

Init ==
  /\ bootState = "init"
  /\ hostType \in {"loopback", "nonloopback", "wildcard"}
  /\ hasToken \in BOOLEAN
  /\ memOpen = FALSE
  /\ diskEnv \in {"none", "stale"}
  /\ dbHandles = 0
  /\ sessions = 0

ConfigValid ==
  /\ hostType /= "wildcard"
  /\ (hostType = "loopback" \/ hasToken = TRUE)

BootListen ==
  /\ bootState = "init"
  /\ (ConfigValid \/ (AllowUnauthedNonLoopback /\ hostType = "nonloopback" /\ hasToken = FALSE))
  /\ bootState' = "listening"
  /\ UNCHANGED <<hostType, hasToken, memOpen, diskEnv, dbHandles, sessions>>

BootRefuse ==
  /\ bootState = "init"
  /\ ~ConfigValid
  /\ bootState' = "refused"
  /\ UNCHANGED <<hostType, hasToken, memOpen, diskEnv, dbHandles, sessions>>

OpenRepo ==
  /\ bootState = "listening"
  /\ memOpen' = TRUE
  /\ diskEnv' = "current"
  /\ dbHandles' = 1
  /\ sessions' = 0
  /\ UNCHANGED <<bootState, hostType, hasToken>>

OpenRepoPersistFailRollback ==
  /\ bootState = "listening"
  /\ memOpen' = TRUE
  /\ diskEnv' = "none"
  /\ dbHandles' = 1
  /\ sessions' = 0
  /\ UNCHANGED <<bootState, hostType, hasToken>>

StartSession ==
  /\ bootState = "listening"
  /\ memOpen = TRUE
  /\ sessions < 2
  /\ sessions' = sessions + 1
  /\ UNCHANGED <<bootState, hostType, hasToken, memOpen, diskEnv, dbHandles>>

DeleteRepo ==
  /\ bootState = "listening"
  /\ (memOpen = TRUE \/ diskEnv /= "none")
  /\ memOpen' = FALSE
  /\ diskEnv' = "none"
  /\ dbHandles' = 0
  /\ sessions' = 0
  /\ UNCHANGED <<bootState, hostType, hasToken>>

Shutdown ==
  /\ bootState = "listening"
  /\ bootState' = "stopped"
  /\ memOpen' = FALSE
  /\ dbHandles' = 0
  /\ sessions' = 0
  /\ UNCHANGED <<hostType, hasToken, diskEnv>>

Next ==
  \/ BootListen
  \/ BootRefuse
  \/ OpenRepo
  \/ OpenRepoPersistFailRollback
  \/ StartSession
  \/ DeleteRepo
  \/ Shutdown

Spec == Init /\ [][Next]_vars

ExposureInterlock ==
  bootState = "listening" => (hostType /= "wildcard" /\ (hostType = "loopback" \/ hasToken = TRUE))

NoHandleLeak ==
  /\ (memOpen => dbHandles = 1)
  /\ (~memOpen => dbHandles = 0)

SessionIntegrity ==
  sessions > 0 => memOpen = TRUE

EnvelopeCoherence ==
  memOpen => diskEnv /= "stale"

====
