# 07 — Machine Learning Pipeline

**Status:** **VERIFIED IMPLEMENTATION** (Coordinator orchestration in `apps/coordinator/src/modules/{jobs,artifacts,models}/`; ML execution in `apps/worker/src/{training,aggregation,evaluation,inference}/`)

## Pipeline Overview

The platform supports four ML task types orchestrated through PostgreSQL tasks and executed by Python workers:

1. **Federated LoRA Training (`training`)** → produces `lora_adapter` artifacts (`adapter_model.safetensors`).
2. **Federated Averaging (`aggregation`)** → automatically triggered once all `training` tasks for a job complete; produces a `model_checkpoint` artifact (`global_adapter.safetensors`).
3. **Causal LM Evaluation (`evaluation`)** → computes average loss and perplexity; produces an `evaluation_result` artifact (`evaluation.json`).
4. **Local GGUF Inference (`inference`)** → gated by the Coordinator's `model_registry` (`status = 'ready'`); executed via `llama_cpp` (`LlamaCppEngine`).

```mermaid
flowchart LR
    Submit["POST /api/v1/jobs"] -->|"jobType: training"| Split["Normalize & Partition Dataset (round-robin)"]
    Split --> TTasks["N Pending Training Tasks"]
    TTasks --> WTrain["Workers: LoRATrainer (PEFT + HF Trainer)"]
    WTrain -->|"adapter_model.safetensors + sha256 + sampleCount"| CompleteT["POST /tasks/:id/complete/:workerId"]
    CompleteT -->|"All training tasks completed"| CreateAgg["Coordinator: ensureAggregationTask()"]
    CreateAgg --> ATask["1 Pending Aggregation Task"]
    ATask --> WAgg["Worker: FedAvgAggregator (safetensors)"]
    WAgg -->|"global_adapter.safetensors"| CompleteA["POST /tasks/:id/complete/:workerId"]
    CompleteA --> JobDone["Job status = completed"]

    JobDone -.->|"Manual API: POST /api/v1/models + PATCH .../status=ready"| Reg["Model Registry (ready)"]
    Reg -->|"Gate check: getReadyModel()"| InfJob["Inference Job Allowed"]
```

## Artifact & Model Lifecycle

1. **Artifact Persistence**:
   - Workers write artifacts to disk under `WORKER_ARTIFACT_ROOT` (default `artifacts/`) and return an `artifact` descriptor inside `result` when calling `POST /api/v1/tasks/:taskId/complete/:workerId`.
   - `registerTaskArtifact()` in `apps/coordinator/src/modules/jobs/task.service.ts` validates and inserts the record into `artifacts` (`UNIQUE (task_id, artifact_type)`).
2. **Model Registry Gating (`apps/coordinator/src/modules/models/`)**:
   - Registering a model (`POST /api/v1/models`) links `(modelName, version)` to an existing `artifactId` with initial status `registered`.
   - Transitioning status via `PATCH /api/v1/models/:modelId/status` enforces:
     - `registered` → `ready` | `failed`
     - `ready` → `deprecated` | `failed`
     - `deprecated` / `failed` → terminal
   - Creating an `inference` job calls `getReadyModel(input.modelName)` (`model_registry.status = 'ready'`, latest `created_at`). If none is `ready`, `createJobService` rejects the request.
   - **Important Note:** Promoting an aggregated `model_checkpoint` artifact into `model_registry` is **not** automated on job completion; it requires explicit calls to `POST /api/v1/models` and `PATCH /api/v1/models/:modelId/status`.

## Observed Runtime Evidence in Working Copy

In `apps/worker/artifacts/jobs/`, several prior execution outputs are present (ignored by `.gitignore` in git, retained in this working copy):
- Multi-worker training runs (e.g., job `4566a973-f636-4fc2-b611-374d359e5269` with `worker-worker-01` and `worker-worker-02` producing `adapter_model.safetensors` on `sshleifer/tiny-gpt2`, followed by `worker-worker-02/global/global_adapter.safetensors`).
- Evaluation run (job `f6a40660-0326-4789-a2f8-42e79e5a5126` producing `evaluation.json` with `averageLoss`, `perplexity`, `sampleCount: 3`, `device: "cuda"`).
