# 13 — API Reference

**Status:** **VERIFIED IMPLEMENTATION**

All Coordinator endpoints are defined in `apps/coordinator/src/app.ts` and `apps/coordinator/src/modules/*/*.routes.ts`. Worker endpoints are defined in `apps/worker/src/api/app.py`.

---

## Part A: Coordinator HTTP API (Default `:4000`)

Global middleware: `@fastify/helmet`, `@fastify/cors` (`origin: false`), `@fastify/rate-limit` (`100 req/min`).

### Health

#### `GET /health`
- **Response `200`:**
  ```json
  { "status": "ok", "service": "coordinator", "environment": "development" }
  ```

---

### Workers (`/api/v1/workers`)

#### `POST /api/v1/workers/register`
- **Body (`registerWorkerSchema`):**
  ```json
  {
    "workerId": "worker-01",
    "hostname": "node-1",
    "capabilities": {
      "cpuCores": 8,
      "memoryMb": 16384,
      "gpu": true,
      "gpuModel": "NVIDIA GeForce RTX 4090",
      "vramMb": 24576
    }
  }
  ```
  - `workerId`: 3–100 chars, regex `/^[a-zA-Z0-9_-]+$/`. `gpuModel` and `vramMb` are optional.
- **Responses:** `201 { "data": Worker }` | `400 { "error": "VALIDATION_ERROR", ... }`

#### `GET /api/v1/workers`
- **Response `200`:** `{ "data": Worker[] }` (ordered by `registered_at ASC`)

#### `GET /api/v1/workers/:workerId`
- **Responses:** `200 { "data": Worker }` | `404 { "error": "WORKER_NOT_FOUND", "message": "Worker not found" }`

#### `POST /api/v1/workers/:workerId/heartbeat`
- **Responses:**
  - `200 { "data": { "workerId": "...", "status": "online", "lastHeartbeatAt": "<ISO8601>" } }`
  - `404 { "error": "WORKER_NOT_FOUND", "message": "Worker not found" }`

---

### Jobs (`/api/v1/jobs`)

#### `POST /api/v1/jobs`
- **Body (`createJobSchema`):**
  - `name` (1–255 chars), `jobType` (`"training" | "inference" | "evaluation"`), `modelName` (1–255 chars), `datasetName` (optional, 1–255 chars), `config`:
    - `workers` (optional int `1..100`, default `1`)
    - If `training`: `dataset` (`string[]`, 1–10,000 items), optional `epochs`, `batchSize`, `learningRate`, `maxLength`, `lora: { r, alpha, dropout }`
    - If `inference`: `prompt` (string), `maxTokens` (default `128`), `temperature` (default `0.7`)
    - If `evaluation`: `dataset` (`string[]`, 1–10,000 items), optional `metrics` (`string[]`), `maxLength`
- **Responses:** `201 JobRecord` | `400 { "error": "Invalid job payload", "details": ... }` | *(Note: domain errors like model-not-ready currently bubble up as `500`)*

#### `GET /api/v1/jobs`
- **Response `200`:** `JobRecord[]` (ordered by `created_at DESC`)

#### `GET /api/v1/jobs/:jobId`
- **Responses:** `200 JobRecord` | `400` (invalid UUID) | `404 { "error": "Job not found" }`

---

### Tasks (`/api/v1/tasks` & `/api/v1/jobs/:jobId/tasks`)

#### `POST /api/v1/tasks`
- **Body (`createTaskSchema`):** `{ "jobId": "<uuid>", "taskType": "training|inference|evaluation|aggregation", "payload": {}, "maxAttempts": 3 }`
- **Responses:** `201 TaskRecord` | `400` | `404 { "error": "Job not found" }` | `409` (parent job is terminal)

#### `GET /api/v1/tasks/:taskId`
- **Responses:** `200 TaskRecord` | `400` | `404 { "error": "Task not found" }`

#### `GET /api/v1/jobs/:jobId/tasks`
- **Responses:** `200 TaskRecord[]` | `400` | `404 { "error": "Job not found" }`

#### `POST /api/v1/tasks/claim`
- **Body:** `{ "workerId": "worker-01" }`
- **Responses:** `200 TaskRecord` (task moved `pending` → `assigned`, `attempt` incremented) | `204` (no claimable task) | `400`

#### `POST /api/v1/tasks/:taskId/running/:workerId`
- **Responses:** `200 TaskRecord` (`assigned` → `running`) | `400` | `409` (task not in `assigned` or owned by another worker)

#### `POST /api/v1/tasks/:taskId/complete/:workerId`
- **Body (`taskResultSchema`):** `{ "result": { ... } }`
  - If `result.artifact` is included, it is validated and inserted into `artifacts` atomically.
- **Responses:** `200 TaskRecord` | `400` | `409`

#### `POST /api/v1/tasks/:taskId/fail/:workerId`
- **Body (`taskFailureSchema`):** `{ "errorMessage": "..." }` (1–5000 chars)
- **Responses:** `200 TaskRecord` (requeued to `pending` if `attempt < maxAttempts`, or `failed` if exhausted) | `400` | *(Note: invalid state throws inside `failTaskService` and returns `500` rather than `409`)*

#### `POST /api/v1/tasks/:taskId/requeue`
- **Responses:** `200 TaskRecord` (`retrying` → `pending`) | `400` | `409`

---

### Artifacts (Root-Mounted — No `/api/v1` Prefix)

> **Note:** `artifactRoutes` is registered in `app.ts` without `{ prefix: "/api/v1" }`.

#### `POST /artifacts`
- **Body (`createArtifactSchema`):** `{ taskId, jobId, workerId?, artifactType ("lora_adapter"|"model_checkpoint"|"evaluation_result"), storageUri, sha256 (64 hex), sizeBytes (>=0), sampleCount? (>0), modelName, format }`
- **Responses:** `201 { "artifact": ArtifactRecord }` | `400` | `500`

#### `GET /artifacts/:artifactId`
- **Responses:** `200 { "artifact": ArtifactRecord }` | `400` | `404`

#### `GET /jobs/:jobId/artifacts`
- **Responses:** `200 { "artifacts": ArtifactRecord[] }` | `400`

#### `GET /tasks/:taskId/artifacts`
- **Responses:** `200 { "artifacts": ArtifactRecord[] }` | `400`

---

### Model Registry (`/api/v1/models`)

#### `POST /api/v1/models`
- **Body (`registerModelSchema`):** `{ modelName, version, artifactId (UUID), baseModelName?, metadata? }`
- **Responses:** `201 { "model": ModelRecord }` | `400` | `409` (e.g., duplicate `(modelName, version)` or `artifactId`, or missing artifact FK)

#### `GET /api/v1/models/:modelId`
- **Responses:** `200 { "model": ModelRecord }` | `400` | `404`

#### `GET /api/v1/models/:modelName/ready`
- **Responses:** `200 { "model": ModelRecord }` (latest `status = 'ready'`) | `400` | `404`

#### `PATCH /api/v1/models/:modelId/status`
- **Body:** `{ "status": "registered" | "ready" | "deprecated" | "failed" }`
- **Responses:** `200 { "model": ModelRecord }` | `400` | `404` | `409` (invalid state transition)

---

## Part B: Worker Standalone HTTP API (`apps/worker/src/api/app.py`, Default `:8000`)

#### `GET /health`
- **Response `200`:** `{ "status": "ok", "workerId": "<settings.worker_id>" }`

#### `POST /api/v1/inference`
- **Body (`InferenceRequestBody`):**
  ```json
  {
    "request_id": "req-001",
    "model": "qwen2.5-1.5b-instruct-q4_k_m",
    "prompt": "Explain distributed systems.",
    "max_tokens": 256,
    "temperature": 0.7
  }
  ```
- **Responses:** `200 InferenceResponseBody` (`{ request_id, model, text }`) | `400` (if `body.model != settings.model_name`) | `422` (Pydantic validation error)
