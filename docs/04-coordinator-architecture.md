# 04 — Coordinator Architecture

**Status:** **VERIFIED IMPLEMENTATION** (`apps/coordinator/src/`)

The Coordinator is a TypeScript / Node.js (>= 22.0.0) control-plane service built on **Fastify 5**, **PostgreSQL (`pg`)**, **Redis (`ioredis`)**, **Zod 4**, **Pino**, and **Anchor/Solana**.

---

## 1. Entrypoint & Process Lifecycle (`src/server.ts`)

`start()` executes a strict startup sequence before accepting traffic:

1. **PostgreSQL Check**: Calls `checkDatabaseConnection()` (`SELECT 1` via `src/db/pool.ts`).
2. **Redis Connection**: Calls `connectRedis()` and `checkRedisConnection()` (`PING` → `PONG` via `src/redis/client.ts`).
3. **Fastify Initialization**: Builds the HTTP server via `buildApp()` (`src/app.ts`) and binds to `env.HOST:env.PORT` (default `0.0.0.0:4000`).
4. **Blockchain Outbox Worker**: Instantiates `BlockchainClient(env.BLOCKCHAIN_RPC_URL, env.BLOCKCHAIN_WALLET_PATH)` → `BlockchainService` → `BlockchainOutboxProcessor` → `BlockchainOutboxWorker`, then calls `blockchainOutboxWorker.start()`.
5. **Graceful Shutdown**: Registers `process.once("SIGINT", shutdown)` and `process.once("SIGTERM", shutdown)`, stopping the outbox worker, closing Fastify (which runs the `onClose` hook to clear background intervals), and closing Redis and PostgreSQL pools.

---

## 2. Fastify Application & Plugins (`src/app.ts`)

`buildApp()` configures:
- **Logger**: Pino logger (`"info"` in `production`, `"debug"` otherwise), `trustProxy: true`.
- **Security Plugins**:
  - `@fastify/helmet`: Standard HTTP security headers.
  - `@fastify/cors`: Configured with `origin: false` (disables cross-origin browser requests).
  - `@fastify/rate-limit`: Global limit of `100` requests per `1 minute` window.
- **Health Endpoint**: `GET /health` returns `{ status: "ok", service: "coordinator", environment: env.NODE_ENV }`.
- **Route Registration**:
  - `workerRoutes` under prefix `/api/v1/workers`
  - `jobRoutes` under prefix `/api/v1`
  - `taskRoutes` under prefix `/api/v1`
  - `artifactRoutes` registered **without** prefix (`/artifacts`, `/jobs/:jobId/artifacts`, `/tasks/:taskId/artifacts`)
  - `modelRoutes` under prefix `/api/v1`
- **Background Loops** (skipped when `env.NODE_ENV === "test"` to keep integration tests deterministic):
  - `startWorkerHealthMonitor(app.log)`
  - `startSchedulerWorker(app.log)`
  - `startTaskRecoveryWorker(app.log)`

---

## 3. Workers Module (`src/modules/workers/`)

| File | Responsibility |
| :--- | :--- |
| `worker.schema.ts` | Zod schemas (`workerCapabilitiesSchema`, `registerWorkerSchema`). `workerId` must be 3–100 chars matching `/^[a-zA-Z0-9_-]+$/`. |
| `worker.routes.ts` | `POST /register`, `GET /`, `POST /:workerId/heartbeat`, `GET /:workerId`. |
| `worker.service.ts` | Converts DB `WorkerRecord` to API `Worker` DTO; delegates CRUD and stale cleanup. |
| `worker.repository.ts` | PostgreSQL queries including `upsertWorker` (`ON CONFLICT (worker_id) DO UPDATE`), `updateWorkerHeartbeat`, and `markStaleWorkersOffline`. |
| `worker.monitor.ts` | `setInterval` loop every `WORKER_HEALTH_CHECK_INTERVAL_SECONDS` (default 15s) calling `markStaleWorkersOffline(WORKER_HEARTBEAT_TIMEOUT_SECONDS)` (default 45s). |

---

## 4. Jobs & Tasks Module (`src/modules/jobs/`)

### Job Creation (`job.service.ts`, `job.schema.ts`, `job.repository.ts`)

`createJobService(input)` handles three job types:

- **Inference (`jobType === "inference"`)**:
  - Validates `config.prompt` (1–100,000 chars), `maxTokens` (default 128), `temperature` (default 0.7).
  - Queries `getReadyModel(input.modelName)`. Throws an `Error` if no `ready` version exists in `model_registry`.
- **Training (`jobType === "training"`)**:
  - Does **not** require a pre-registered model in `model_registry`; optionally calls `getLatestModelByName(input.modelName)` to determine `modelVersion` (defaults to `"training"`).
  - Normalizes `config.dataset` via `.trim()`, partitions round-robin across `workerCount` (`index % workerCount`; errors if `workerCount > dataset.length`), and computes `SHA-256(JSON.stringify(trainingDataset))`.
  - Atomically inside `withTransaction`: inserts `jobs`, inserts `workerCount` `tasks`, and inserts a `REGISTER_JOB` row into `blockchain_outbox` with `idempotencyKey = "REGISTER_JOB:${jobId}"`.
- **Evaluation (`jobType === "evaluation"`)**:
  - Validates `config.dataset` (1–10,000 strings) and optional `metrics`. Passes the full dataset to each created task.

> **Implementation Note (`lora` config propagation):** `trainingConfigSchema` validates `config.lora` (`r`, `alpha`, `dropout`), and `buildTaskPayload()` stores the full `input.config` under `payload.config`, while promoting `epochs`, `batchSize`, `learningRate`, and `maxLength` to top-level payload fields. `lora` is **not** promoted to top-level `payload.lora` by `buildTaskPayload()`.

### Task Claiming (`task.repository.ts` -> `claimNextPendingTask`)

Uses a PostgreSQL transaction with `ORDER BY t.created_at ASC FOR UPDATE SKIP LOCKED LIMIT 1`:
- **Non-training tasks** (`inference`, `evaluation`, `aggregation`): Claimed in FIFO order.
- **Training tasks**: Enforces worker-aware distribution:
  1. The requesting `workerId` must **not** already own an `assigned` or `running` `training` task for the same `job_id`.
  2. Either the number of active (`assigned`/`running`) training tasks for that `job_id` is strictly less than the count of `online` workers in `workers`, **or** there are currently zero `online` workers (preserving standalone repository testability).
- Transitions the claimed row to `status = 'assigned'`, sets `worker_id`, increments `attempt = attempt + 1`, and sets `assigned_at = NOW()`.

### Task Completion, Artifact Registration & Aggregation Trigger (`task.service.ts`)

`completeTaskService(taskId, workerId, input)` executes everything inside **one PostgreSQL transaction**:
1. `markTaskCompleted(taskId, workerId, input.result, client)`: Requires `status = 'running'` and matching `worker_id`.
2. `registerTaskArtifact(input.result, client)`: If `result.artifact` exists, validates `artifactType` (`lora_adapter`, `model_checkpoint`, `evaluation_result`), 64-char hex `sha256`, non-negative `sizeBytes`, and positive integer `sampleCount` (mandatory for `lora_adapter`), then inserts into `artifacts`.
3. `ensureAggregationTask(jobId, client)` (for `taskType === 'training'`):
   - Locks the parent `jobs` row `FOR UPDATE` to serialize concurrent training task completions.
   - Checks whether an `aggregation` task already exists (backed by partial unique index `idx_tasks_one_aggregation_per_job`).
   - Checks if `completed_training_tasks === total_training_tasks`.
   - Fetches all `lora_adapter` artifacts via `findTrainingArtifactsForAggregation`, verifies `artifacts.length === totalTrainingTasks`, and creates one `aggregation` task with `payload = { modelName, artifacts: [{ path, sampleCount, sha256, workerId, taskId }] }`.
4. `reconcileJobStatus(jobId, client)`:
   - Locks the `jobs` row `FOR UPDATE` and skips terminal jobs (`completed`, `failed`, `cancelled`).
   - Any `failed` task → job becomes `failed`.
   - For `training` jobs: requires **both** all `training` tasks completed **and** `aggregation` task(s) completed → job becomes `completed`.
   - For `inference` / `evaluation` jobs: all tasks completed → job becomes `completed`.

### Task Failure & Recovery

- **Explicit Failure (`failTaskService` in `task.service.ts`)**: Runs in a transaction; `markTaskFailed` sets `status = 'retrying'` if `attempt < max_attempts`, else `'failed'`. If `'retrying'`, `requeueTask` immediately resets `worker_id = NULL` and `status = 'pending'` in the same transaction; if `'failed'`, calls `reconcileJobStatus`.
- **Timeout Recovery (`task.recovery.worker.ts`, `task.recovery.service.ts`, `task.recovery.repository.ts`)**:
  - Runs every `TASK_RECOVERY_INTERVAL_SECONDS` (default 15s) guarded by Redis lock `tasks:recovery:global-lock` (TTL 10s).
  - `recoverTimedOutTasks(timeoutSeconds)` finds tasks in `('assigned', 'running')` where `COALESCE(started_at, assigned_at, created_at) < NOW() - make_interval(secs => $1)` (default 300s).
  - If `attempt < max_attempts`, resets task to `pending`, clears `worker_id`, `assigned_at`, `started_at`, and records a timeout message; otherwise sets `status = 'failed'` and `failed_at = NOW()`. *(Note: recovery does not invoke `reconcileJobStatus`.)*

---

## 5. Scheduler Module (`src/modules/scheduler/`)

- `scheduler.worker.ts` runs immediately at startup and every `5000 ms`, guarded by local `running` flag and Redis distributed lock `scheduler:global-lock` (TTL 10s).
- `runSchedulerCycle()` fetches up to 10 `pending` jobs (`findPendingJobs`), checks `countTasksForJob(jobId) > 0`, and transitions them to `running` via `markJobRunning(jobId)`.
- `scheduler.repository.ts` also retains a `createJobTasks()` helper that is unused at runtime because task creation is performed atomically by `createJobService()`.

---

## 6. Artifacts, Model Registry & Blockchain Modules

- **Artifacts (`src/modules/artifacts/`)**: CRUD routes and repository for `artifacts` table (`UNIQUE (task_id, artifact_type)`), plus `findTrainingArtifactsForAggregation()`.
- **Models (`src/modules/models/`)**: Manages `model_registry` with an explicit status state machine in `model.service.ts`:
  - `registered` → `ready` | `failed`
  - `ready` → `deprecated` | `failed`
  - `deprecated` → *(terminal)*
  - `failed` → *(terminal)*
- **Blockchain (`src/modules/blockchain/`)**: Outbox repository, processor, worker, service, and Anchor client. See [11 — Blockchain Training Registry](11-blockchain-training-registry.md).
