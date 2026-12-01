# 02 — System Architecture

## Architectural Overview

**Decentralized LLM** follows a **hub-and-spoke control-plane/data-plane architecture** backed by **PostgreSQL** as the system of record, **Redis** for distributed mutual exclusion, **Python compute workers** for ML execution, and **Solana** for asynchronous on-chain provenance registration.

```mermaid
flowchart TB
    Client["API Client / CLI / (Dashboard N/A)"] -->|HTTP REST| Coord["Coordinator (Fastify / Node.js :4000)"]

    subgraph ControlPlane["Coordinator Control Plane (apps/coordinator)"]
        Coord --> Routes["REST Routes (workers, jobs, tasks, artifacts, models)"]
        Coord --> HealthMon["Worker Health Monitor (15s)"]
        Coord --> Sched["Scheduler Worker (5s)"]
        Coord --> Recov["Task Recovery Worker (15s)"]
        Coord --> OutboxW["Blockchain Outbox Worker (15s)"]
    end

    Routes --> PG[("PostgreSQL 17 (:5433)")]
    HealthMon --> PG
    Sched --> PG
    Recov --> PG
    OutboxW --> PG

    Sched -->|acquireLock/releaseLock| Redis[("Redis 7 (:6379)")]
    Recov -->|acquireLock/releaseLock| Redis

    OutboxW -->|Anchor RPC / Keypair| Solana["Solana Devnet (blockchain_training_registry)"]

    subgraph DataPlane["Compute Workers (apps/worker)"]
        WorkerMain["Worker Daemon (src/main.py)"]
        WorkerAPI["Standalone Inference API (:8000, src/server.py)"]
        WorkerMain -->|HTTP Poll: register, heartbeat, claim, running, complete, fail| Routes
        WorkerMain --> Executor["TaskExecutor"]
        Executor --> Train["TrainingService (PEFT LoRA)"]
        Executor --> Agg["AggregationService (FedAvg)"]
        Executor --> Eval["EvaluationService (Loss/PPL)"]
        Executor --> Inf["InferenceService (llama.cpp)"]
        WorkerAPI --> Inf
    end

    Train -->|Write adapter_model.safetensors| SharedFS[("Local / Shared Artifact Storage")]
    Agg -->|Read adapters & Write global_adapter.safetensors| SharedFS
    Eval -->|Write evaluation.json| SharedFS
```

## Architectural Boundaries

### 1. Control Plane (`apps/coordinator/`) — **VERIFIED IMPLEMENTATION**
- **Stateless HTTP API**: Built on Fastify 5 (`apps/coordinator/src/app.ts`). All persistent state (workers, jobs, tasks, artifacts, models, blockchain outbox) lives in PostgreSQL.
- **Multi-Instance Safety**:
  - Background workers (`scheduler.worker.ts` and `task.recovery.worker.ts`) use Redis distributed locks (`acquireLock` / `releaseLock` in `src/redis/lock.ts`) plus in-process `running` flags so multiple Coordinator replicas do not duplicate scheduling or recovery work.
  - Task claiming (`claimNextPendingTask`) and outbox claiming (`claimPendingBlockchainOutboxEvents`) use PostgreSQL `FOR UPDATE SKIP LOCKED` transactions for lock-free horizontal concurrency across workers and outbox processors.
- **Transactional Outbox Pattern**: Job creation (`createJobService`) writes the `jobs` row, `tasks` rows, and `blockchain_outbox` (`REGISTER_JOB`) row inside a single PostgreSQL transaction (`withTransaction`). Blockchain RPC calls are completely decoupled into `BlockchainOutboxWorker` (`src/server.ts`).

### 2. Compute Plane (`apps/worker/`) — **VERIFIED IMPLEMENTATION**
- **Pull-Based Worker Daemon (`src/main.py`)**: Workers initiate all communication toward the Coordinator over HTTP (`httpx.Client` in `src/coordinator/client.py`). The Coordinator never pushes tasks to workers.
- **Decoupled Heartbeat Thread**: `src/main.py` runs `heartbeat_loop` on a daemon `threading.Thread` so long-running training or evaluation tasks on the main thread do not block periodic heartbeats (`WORKER_HEARTBEAT_TIMEOUT_SECONDS = 45`, `WORKER_HEARTBEAT_INTERVAL_SECONDS = 15`).
- **Dual-Mode Inference**:
  - Standalone HTTP server (`src/server.py` -> `src/api/app.py` via Uvicorn on port `8000`) exposing `GET /health` and `POST /api/v1/inference`.
  - Task-based inference via `TaskExecutor._execute_inference()` (currently contains an interface bug; see [10 — Model Evaluation & Inference](10-model-evaluation-and-inference.md)).
- **Artifact Persistence**: Workers write generated files (`adapter_model.safetensors`, `global_adapter.safetensors`, `evaluation.json`) under `WORKER_ARTIFACT_ROOT` (default `artifacts/`) and submit metadata (`storageUri`, `sha256`, `sizeBytes`, `sampleCount`) inside the task completion payload (`POST /api/v1/tasks/:taskId/complete/:workerId`).

### 3. On-Chain Registry (`blockchain-training-registry/`) — **VERIFIED IMPLEMENTATION**
- Deployed as an Anchor program (`AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT`) targeting Solana Devnet.
- Maintains two PDA account types: `TrainingJob` (keyed by `SHA-256(jobId)`) and `TrainingRound` (keyed by `TrainingJob` pubkey + `u64` little-endian round number).
- Enforces authority signature verification and a strict status transition state machine (`Registered` → `Running` | `Failed`, `Running` → `Completed` | `Failed`).

### 4. Missing / Empty Subsystems — **NOT AVAILABLE IN WORKING COPY**
- `apps/dashboard/`: Empty directory; no frontend source files exist in this working copy.
- `shared/schemas/`, `shared/crypto/`, `ml/*`, `docker/`, `infrastructure/postgres/`, `datasets/`, `checkpoints/`: Empty directories in this working copy. Note that Coordinator schemas (`*.schema.ts`), Coordinator crypto (`blockchain.crypto.ts`), and ML code (`apps/worker/src/{training,aggregation,evaluation,inference}/`) are self-contained inside `apps/coordinator` and `apps/worker`.

## Inter-Component Communication Summary

| Source | Target | Protocol / Mechanism | Purpose |
| :--- | :--- | :--- | :--- |
| Worker (`main.py`) | Coordinator (`app.ts`) | HTTP/1.1 JSON (`httpx`) | Registration, heartbeats, task claim/start/complete/fail |
| Coordinator | PostgreSQL 17 | TCP (`pg` Pool, max 10) | ACID state persistence, `SKIP LOCKED` queues, outbox |
| Coordinator | Redis 7 | TCP (`ioredis`) | Distributed locks (`SET EX NX` + Lua `DEL`) |
| Coordinator (`BlockchainClient`) | Solana Devnet | HTTPS JSON-RPC (`@solana/web3.js` / Anchor) | `registerTrainingJob`, `updateTrainingStatus`, `recordTrainingRound` |
| Worker (`LoRATrainer` / `ModelEvaluator`) | Hugging Face Hub / Local Cache | HTTPS / File I/O | Downloading/loading `AutoTokenizer` & `AutoModelForCausalLM` |
| Worker (`LlamaCppEngine`) | Local Disk | File I/O (`llama_cpp`) | Loading `.gguf` quantized weights |
| Aggregation Worker | Local / Shared FS | File I/O (`safetensors`) | Reading worker `adapter_model.safetensors` from `storageUri` |
