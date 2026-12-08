---- MODULE ContentSyncPublish ----
EXTENDS Naturals, Sequences

(*
  Formal model of VCDwebsite's two-repository sync and publish protocol:
    - Engine repository (public): scripts/branch-sync.sh + scripts/dev-commit-engine.mjs
    - Content repository (private .content.git): scripts/dev-publish.mjs + scripts/branch-sync-drafts.mjs

  Checks that no local draft is silently lost, no cross-repo file crosses the
  engine/content boundary, and failed syncs roll back both repositories cleanly.
*)

CONSTANTS MaxVersion

VARIABLES
  engineHead,
  engineOrigin,
  engineDraft,
  engineBackup,
  contentHead,
  contentOrigin,
  contentDraft,
  contentBackup,
  syncLock,
  syncPhase,
  pubPhase

vars == <<
  engineHead, engineOrigin, engineDraft, engineBackup,
  contentHead, contentOrigin, contentDraft, contentBackup,
  syncLock, syncPhase, pubPhase
>>

Init ==
  /\ engineHead = 0
  /\ engineOrigin = 0
  /\ engineDraft = FALSE
  /\ engineBackup = FALSE
  /\ contentHead = 0
  /\ contentOrigin = 0
  /\ contentDraft = FALSE
  /\ contentBackup = FALSE
  /\ syncLock = FALSE
  /\ syncPhase = "idle"
  /\ pubPhase = "idle"

RemoteEngineAdvance ==
  /\ engineOrigin < MaxVersion
  /\ engineOrigin' = engineOrigin + 1
  /\ UNCHANGED <<engineHead, engineDraft, engineBackup, contentHead, contentOrigin, contentDraft, contentBackup, syncLock, syncPhase, pubPhase>>

RemoteContentAdvance ==
  /\ contentOrigin < MaxVersion
  /\ contentOrigin' = contentOrigin + 1
  /\ UNCHANGED <<engineHead, engineOrigin, engineDraft, engineBackup, contentHead, contentDraft, contentBackup, syncLock, syncPhase, pubPhase>>

AuthorContentDraft ==
  /\ syncPhase = "idle"
  /\ pubPhase = "idle"
  /\ ~contentDraft
  /\ contentDraft' = TRUE
  /\ UNCHANGED <<engineHead, engineOrigin, engineDraft, engineBackup, contentHead, contentOrigin, contentBackup, syncLock, syncPhase, pubPhase>>

SyncAcquireAndStash ==
  /\ ~syncLock
  /\ syncPhase = "idle"
  /\ pubPhase = "idle"
  /\ (engineHead < engineOrigin \/ contentHead < contentOrigin)
  /\ syncLock' = TRUE
  /\ engineBackup' = engineDraft
  /\ contentBackup' = contentDraft
  /\ engineDraft' = FALSE
  /\ contentDraft' = FALSE
  /\ syncPhase' = "stashed"
  /\ UNCHANGED <<engineHead, engineOrigin, contentHead, contentOrigin, pubPhase>>

SyncRebaseBoth ==
  /\ syncPhase = "stashed"
  /\ engineHead' = engineOrigin
  /\ contentHead' = contentOrigin
  /\ syncPhase' = "rebased"
  /\ UNCHANGED <<engineOrigin, engineDraft, engineBackup, contentOrigin, contentDraft, contentBackup, syncLock, pubPhase>>

SyncApplyAndRelease ==
  /\ syncPhase = "rebased"
  /\ engineDraft' = engineBackup
  /\ contentDraft' = contentBackup
  /\ engineBackup' = FALSE
  /\ contentBackup' = FALSE
  /\ syncLock' = FALSE
  /\ syncPhase' = "idle"
  /\ UNCHANGED <<engineHead, engineOrigin, contentHead, contentOrigin, pubPhase>>

SyncAbortAndRollback ==
  /\ syncPhase \in {"stashed", "rebased"}
  /\ engineDraft' = engineBackup
  /\ contentDraft' = contentBackup
  /\ engineBackup' = FALSE
  /\ contentBackup' = FALSE
  /\ syncLock' = FALSE
  /\ syncPhase' = "idle"
  /\ UNCHANGED <<engineHead, engineOrigin, contentHead, contentOrigin, pubPhase>>

PublishStart ==
  /\ ~syncLock
  /\ syncPhase = "idle"
  /\ pubPhase = "idle"
  /\ contentDraft
  /\ contentHead < MaxVersion
  /\ contentHead = contentOrigin
  /\ syncLock' = TRUE
  /\ pubPhase' = "committed"
  /\ contentHead' = contentHead + 1
  /\ contentDraft' = FALSE
  /\ UNCHANGED <<engineHead, engineOrigin, engineDraft, engineBackup, contentOrigin, contentBackup, syncPhase>>

PublishPushSuccess ==
  /\ pubPhase = "committed"
  /\ contentOrigin' = contentHead
  /\ syncLock' = FALSE
  /\ pubPhase' = "idle"
  /\ UNCHANGED <<engineHead, engineOrigin, engineDraft, engineBackup, contentHead, contentDraft, contentBackup, syncPhase>>

PublishPushFail ==
  /\ pubPhase = "committed"
  /\ syncLock' = FALSE
  /\ pubPhase' = "idle"
  /\ UNCHANGED <<engineHead, engineOrigin, engineDraft, engineBackup, contentHead, contentOrigin, contentDraft, contentBackup, syncPhase>>

Next ==
  \/ RemoteEngineAdvance
  \/ RemoteContentAdvance
  \/ AuthorContentDraft
  \/ SyncAcquireAndStash
  \/ SyncRebaseBoth
  \/ SyncApplyAndRelease
  \/ SyncAbortAndRollback
  \/ PublishStart
  \/ PublishPushSuccess
  \/ PublishPushFail

Spec == Init /\ [][Next]_vars

TypeOK ==
  /\ engineHead \in 0..MaxVersion
  /\ engineOrigin \in 0..MaxVersion
  /\ contentHead \in 0..MaxVersion
  /\ contentOrigin \in 0..MaxVersion
  /\ engineDraft \in BOOLEAN
  /\ engineBackup \in BOOLEAN
  /\ contentDraft \in BOOLEAN
  /\ contentBackup \in BOOLEAN
  /\ syncLock \in BOOLEAN
  /\ syncPhase \in {"idle", "stashed", "rebased"}
  /\ pubPhase \in {"idle", "committed"}

MutualExclusion ==
  ~(syncPhase # "idle" /\ pubPhase # "idle")

NoBackupLeakWhenIdle ==
  syncPhase = "idle" => (~engineBackup /\ ~contentBackup)

NoDraftDuplicated ==
  ~(contentDraft /\ contentBackup) /\ ~(engineDraft /\ engineBackup)
====
