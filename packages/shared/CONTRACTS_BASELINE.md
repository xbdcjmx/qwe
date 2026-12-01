# ScholarPulse Shared Contracts Baseline (Phase 0)

> Frozen on Phase 0. Append-only: new optional fields and new event variants are allowed;
> renaming, removing, or changing the type of an existing field is forbidden.

## 1. Canonical entities (spec 6.5)

| Entity | Fields |
| --- | --- |
| `Course` | `courseId`, `name`, `code?`, `semester?`, `createdAt` |
| `LectureSession` | `sessionId`, `courseId`, `title`, `startedAt`, `endedAt?`, `audioSegmentCount`, `noteBlockCount`, `needsReviewCount`, `status` |
| `AudioSegment` | `audioSegmentId`, `sessionId`, `startMs`, `endMs`, `transcript`, `confidence`, `sha256` |
| `VisualSnapshot` | `snapshotId`, `sessionId`, `kind`, `pptPageNum?`, `latexBlocks`, `bboxJson`, `sha256` |
| `NoteBlock` | `blockId`, `sessionId`, `concept?`, `contentMd`, `blockType`, `confidenceScore`, `needsReview`, `userVerified`, `auditVerdict?` |
| `EvidenceLink` | `evidenceLinkId`, `noteBlockId`, `audioSegmentId?`, `snapshotId?`, `audioStartMs?`, `pptPageNum?` |
| `CorrectionLog` | `correctionId`, `noteBlockId`, `kind`, `beforeMd`, `afterMd`, `createdAt` |
| `KnowledgeNode` | `nodeId`, `courseId`, `normalizedKey`, `label` |
| `KnowledgeEdge` | `edgeId`, `courseId`, `sourceNodeId`, `targetNodeId`, `relationType` |
| `IngestionJob` | `jobId`, `sessionId`, `type`, `status`, `percent`, `doneCount`, `totalCount`, `error?` |
| `ApiTelemetry` | `requestId`, `task`, `model`, `latencyMs`, `promptTokens`, `completionTokens`, `cachedTokens`, `success`, `errorCode?` |

## 2. SSE events (7)

`thinking` | `token` | `citation` | `warning` | `progress` | `error` | `done`

All frames use `data: {json}\n\n`; keepalive comments are `: ping\n\n`.

## 3. WebSocket messages (10)

- ASR channel (4): `started`, `sentence`, `complete`, `error`
- Sync channel (6): `hello`, `pong`, `state`, `note_synced`, `notes_updated`, `job_progress`

## 4. ProblemDetail (RFC 7807)

Required: `type`, `title`, `status`, `detail`, `errorCode`, `requestId`.
Content type: `application/problem+json`. Optional compatibility: `code`, `message`.

## 5. Live API views (`Api*`)

`ApiCourseOut`, `ApiSessionOut`, `ApiSessionSummary`, `ApiAudioSegmentOut`,
`ApiVisualSnapshotOut`, `ApiEvidenceOut`, `ApiNoteBlockOut`, `ApiDoubtMarker`,
`ApiSessionDetail`, `ApiCorrectionOut`, `ApiAlignmentReport`, `ApiCitation`,
`ApiRagAnswer`, `ApiSocraticAnswer`, `ApiGraphNode`, `ApiGraphEdge`,
`ApiKnowledgeGraph`, `ApiConceptNote`, `ApiConceptDetail`, `ApiBucketMetric`,
`ApiTokenMetric`, `ApiEdgeFilter`, `ApiSyncLatency`, `ApiAnalytics`,
`ApiErrorBody`, `ApiHealthComponent`, `ApiModelKeyStatus`, `ApiHealthComponents`,
`ApiHealthStatus`, `ApiConfigModels`, `ApiConfigStatus`, `BoundingBox`.

## 6. Known drift vs. the current running database (resolved in Phase 1)

| Canonical field | Current wire / DB field |
| --- | --- |
| `Course.courseId` | `id` |
| `Course.semester` | `term` |
| `LectureSession.sessionId` | `id` |
| `LectureSession.status` | `syncStatus` (DB `sync_status`) |
| `CorrectionLog.beforeMd` / `afterMd` | `originalText` / `correctedText` |
| `KnowledgeEdge.sourceNodeId` / `targetNodeId` | `sourceConcept` / `targetConcept` |
| `IngestionJob.type` | `kind` |
| `IngestionJob.status` initial state | `pending` vs `queued` |
| `ApiTelemetry.requestId` / `cachedTokens` | 当前 `api_telemetry` 表无对应列 |
| `KnowledgeNode` | 当前无 `knowledge_nodes` 表 |

The canonical layer and the `Api*` compatibility layer coexist in Phase 0.
Database/table convergence belongs to Phase 1.