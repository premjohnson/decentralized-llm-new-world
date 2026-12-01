# 20 — Limitations & Technical Decisions

## 1. Key Technical Decisions Observed in Codebase

1. **PostgreSQL as Both State Store and Work Queue (`FOR UPDATE SKIP LOCKED`)**:
   - Instead of introducing RabbitMQ or Kafka, tasks (`claimNextPendingTask`) and blockchain events (`claimPendingBlockchainOutboxEvents`) are queued in PostgreSQL tables and claimed atomically using `FOR UPDATE SKIP LOCKED`. This simplifies transactional consistency (e.g., creating a job, its tasks, and its `REGISTER_JOB` outbox event in one ACID commit).
2. **Transactional Outbox for Solana Writes**:
   - `createJobService` never blocks HTTP `POST /api/v1/jobs` on Solana RPC latency. Instead, it writes to `blockchain_outbox` inside the same PostgreSQL transaction and delegates RPC execution + idempotent retry to `BlockchainOutboxWorker`.
3. **Redis Distributed Locks for Singleton Loops Only**:
   - Redis (`acquireLock`/`releaseLock`) coordinates multi-Coordinator singleton loops (`scheduler:global-lock` and `tasks:recovery:global-lock`) rather than caching hot state.
4. **Decoupled Worker Heartbeat Thread**:
   - `apps/worker/src/main.py` isolates heartbeats in a background daemon thread so minutes-long PyTorch LoRA training runs on the main thread do not trigger `WORKER_HEARTBEAT_TIMEOUT_SECONDS` (`45s`) expiration.
5. **Dual-Engine ML Split**:
   - Training and evaluation use Hugging Face `transformers` + `peft` + `torch` (with `.safetensors` serialization for FedAvg), while local serving (`LlamaCppEngine`) uses quantized GGUF models via `llama_cpp_python`.

---

## 2. Verified Implementation Bugs & Integration Gaps

| Area | Observation | File Reference |
| :--- | :--- | :--- |
| **Daemon Inference Task Mismatch** | `TaskExecutor._execute_inference` constructs `InferenceRequest(model_name=...)`, calls `inference_service.generate(...)`, and reads `result.model_name`, whereas `InferenceRequest`/`InferenceResponse` define `model` and `InferenceService` defines `infer()`. | `apps/worker/src/tasks/executor.py`, `apps/worker/src/inference/{types,service}.py` |
| **LoRA Hyperparameters Not Promoted** | `createJobSchema` validates `config.lora`, and `TrainingService` reads top-level `payload.get("lora", {})`, but `buildTaskPayload()` in `job.service.ts` does not promote `config.lora` to top-level `payload.lora` (it only nests it in `payload.config.lora`). | `apps/coordinator/src/modules/jobs/job.service.ts`, `apps/worker/src/training/service.py` |
| **Blockchain Lifecycle Partially Wired** | `blockchain_outbox`, `BlockchainOutboxProcessor`, `BlockchainService`, `BlockchainClient`, and `lib.rs` all implement `UPDATE_STATUS` and `RECORD_ROUND`, but only `REGISTER_JOB` is enqueued by `job.service.ts`. | `apps/coordinator/src/modules/jobs/job.service.ts`, `scheduler.service.ts`, `task.service.ts` |
| **Single-Round Aggregation Assumption** | Migration `006` enforces one `aggregation` task per `job_id`, and `TrainingService` loads a fresh base model from Hugging Face rather than resuming from an aggregated global LoRA adapter across multiple rounds. | `apps/coordinator/src/db/migrations/006_one_aggregation_task_per_job.sql`, `apps/worker/src/training/trainer.py` |
| **Shared Filesystem Assumption** | `TrainingService` stores local absolute paths as `storageUri`, which `AggregationService` reads directly from disk—preventing cross-machine aggregation without shared storage. | `apps/worker/src/training/service.py`, `apps/worker/src/aggregation/service.py` |
| **Error Mapping Gaps in Routes** | `job.routes.ts` does not map domain errors from `createJobService` (e.g., model not ready, `workers > dataset.length`) to 4xx; `task.service.ts` `failTaskService` throws instead of returning `null`, bypassing `task.routes.ts`'s 409 check. | `apps/coordinator/src/modules/jobs/job.routes.ts`, `task.service.ts`, `task.routes.ts` |
| **Artifact Route Prefix Inconsistency** | `artifactRoutes` is registered without `/api/v1` prefix (`/artifacts`), while all other resource routes use `/api/v1`. | `apps/coordinator/src/app.ts` |
| **Recovery Doesn't Reconcile Parent Job** | `recoverTimedOutTasks()` can transition an exhausted task to `'failed'`, but does not call `reconcileJobStatus()`, leaving the parent job `'running'`. | `apps/coordinator/src/modules/jobs/task.recovery.repository.ts` |
| **GGUF Required Even for Training Workers** | `TaskExecutor.__init__` eagerly loads `LlamaCppEngine` at worker startup, preventing a training-only worker from booting without the `.gguf` model file. | `apps/worker/src/tasks/executor.py` |

---

## 3. Future Development Directions

1. Fix `TaskExecutor._execute_inference` to match `InferenceRequest.model` / `InferenceService.infer()` and lazily initialize `LlamaCppEngine` when an inference task arrives.
2. Enqueue `UPDATE_STATUS` (`running`, `completed`, `failed`) and `RECORD_ROUND` events in `blockchain_outbox` from `scheduler.service.ts`, `task.service.ts`, and `job.repository.ts`, and automate `model_registry` registration after aggregation.
3. Replace local `storageUri` filesystem paths with object storage (e.g., S3/MinIO) or HTTP artifact upload/download endpoints on the Coordinator.
4. Add authentication/authorization (worker tokens/mTLS, API auth) and CORS configuration when integrating the web dashboard (`apps/dashboard/`).
5. Add multi-round federated training support (feeding `global_adapter.safetensors` into round $N+1$) and connect `EvaluationService` to validate aggregated adapters before promoting models to `ready`.
