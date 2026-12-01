# Decentralized LLM

A distributed LLM orchestration, federated LoRA fine-tuning, FedAvg aggregation, evaluation, local GGUF inference, and Solana-backed training provenance platform.

> **Documentation Index:** Full engineering documentation is available in [`docs/README.md`](docs/README.md).
>
> **Working Copy Notice:** This repository was analyzed from a sanitized Windows working copy of the original WSL project. Certain directories (`apps/dashboard/`, `shared/`, `ml/`, `docker/`, `datasets/`, `checkpoints/`, `infrastructure/postgres/`) are empty (`NOT AVAILABLE IN WORKING COPY`), and `apps/coordinator/.env` was intentionally excluded from inspection (`INTENTIONALLY EXCLUDED / SECURITY-RESTRICTED`).

---

## 1. Project Overview

**Decentralized LLM** coordinates distributed Python compute workers from a central Node.js/TypeScript control plane (**Coordinator**) backed by **PostgreSQL 17**, **Redis 7**, and an **Anchor/Solana** smart contract (**Blockchain Training Registry**).

The platform supports submitting `training`, `evaluation`, and `inference` jobs, partitioning training datasets across online workers, fine-tuning causal language models with **LoRA (PEFT)**, automatically triggering **Federated Averaging (FedAvg)** once all worker training tasks complete, gating inference jobs behind a **Model Registry**, and asynchronously anchoring training job records on Solana Devnet via a **transactional outbox**.

## 2. Problem Statement

Coordinating distributed LLM workloads across unreliable or heterogeneous workers requires solving four core problems:
- **Atomic Work Distribution:** Multiple polling workers must claim tasks without race conditions while ensuring distributed training jobs spread partitions across distinct online workers.
- **Multi-Stage Federated Orchestration:** A federated training job cannot be marked complete until all local LoRA adapters are collected and merged via weighted FedAvg into a global checkpoint.
- **Crash & Timeout Resilience:** Workers can disconnect mid-task; stale workers must be marked offline and timed-out tasks must be safely recovered and retried.
- **Non-Blocking On-Chain Provenance:** Recording training job metadata on Solana must never stall or corrupt PostgreSQL transactions during RPC outages.

## 3. Objectives

- Provide an ACID-compliant Fastify + PostgreSQL control plane (`apps/coordinator`) with Redis-locked background monitors and `FOR UPDATE SKIP LOCKED` task queues.
- Provide a hardware-aware Python compute worker (`apps/worker`) supporting LoRA training (`transformers` + `peft`), FedAvg (`safetensors`), perplexity evaluation, and `llama.cpp` GGUF inference.
- Maintain a deterministic Solana Anchor registry (`blockchain-training-registry`) synchronized reliably via the Coordinator's `blockchain_outbox` table.

## 4. Verified Features

- **Worker Lifecycle & Health Monitoring** (`VERIFIED IMPLEMENTATION`): Hardware capability detection (CPU cores, RAM, NVIDIA GPU/VRAM/CUDA via `nvidia-smi`), registration (`POST /api/v1/workers/register`), independent background heartbeat thread, and automatic offline marking after `WORKER_HEARTBEAT_TIMEOUT_SECONDS` (default `45s`).
- **Job & Task Orchestration** (`VERIFIED IMPLEMENTATION`): Zod-validated `training`, `inference`, and `evaluation` job creation, round-robin dataset partitioning, worker-aware `FOR UPDATE SKIP LOCKED` task claiming, automatic retry/requeue (`attempt < max_attempts`), and Redis-locked stale task recovery (`TASK_RECOVERY_TIMEOUT_SECONDS`, default `300s`).
- **Federated LoRA Training & FedAvg Aggregation** (`VERIFIED IMPLEMENTATION`): Local PEFT LoRA fine-tuning producing `adapter_model.safetensors`, atomic Coordinator trigger (`ensureAggregationTask`) protected by `idx_tasks_one_aggregation_per_job`, and sample-count-weighted FedAvg producing `global_adapter.safetensors`.
- **Model Evaluation & Model Registry Gate** (`VERIFIED IMPLEMENTATION`): Causal LM loss and perplexity evaluation (`evaluation.json`), Model Registry state machine (`registered` → `ready` → `deprecated` / `failed`), and inference job gating requiring a `ready` model.
- **Local GGUF Inference** (`PARTIALLY VERIFIED`): Standalone FastAPI + `llama_cpp` inference server (`apps/worker/src/server.py`) is fully implemented; daemon task-based inference in `apps/worker/src/tasks/executor.py` currently has an interface mismatch with `InferenceRequest`/`InferenceService`.
- **Solana Blockchain Training Registry & Outbox** (`PARTIALLY VERIFIED`): Anchor program (`AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT`) with `TrainingJob` and `TrainingRound` PDAs, plus transactional outbox processor (`REGISTER_JOB`, `UPDATE_STATUS`, `RECORD_ROUND`). Currently `job.service.ts` enqueues `REGISTER_JOB`; `UPDATE_STATUS` and `RECORD_ROUND` are implemented in the outbox processor and smart contract but not yet enqueued by job/task transitions.

## 5. Technology Stack

| Layer | Technologies | Source |
| :--- | :--- | :--- |
| **Coordinator** | Node.js `>=22.0.0`, TypeScript `7.0.2`, Fastify `5.12.5`, Zod `4.6.5`, Pino `10.4.0`, `pg`, `ioredis` | [`apps/coordinator/package.json`](apps/coordinator/package.json) |
| **Worker** | Python, `httpx`, `pydantic` / `pydantic-settings`, `psutil`, FastAPI, Uvicorn | [`apps/worker/requirements.txt`](apps/worker/requirements.txt), [`requirements-training.txt`](apps/worker/requirements-training.txt) |
| **ML & Inference** | PyTorch `2.9.1+cu130`, `transformers` `5.18.0`, `peft` `0.21.2`, `datasets` `5.0.1`, `safetensors` `0.8.0`, `llama_cpp_python` `0.3.35` | [`apps/worker/requirements-training.txt`](apps/worker/requirements-training.txt) |
| **Blockchain** | Solana, Rust `1.89.0`, Anchor `0.32.1`, `@coral-xyz/anchor`, `@solana/web3.js` `1.99.0` | [`Anchor.toml`](blockchain-training-registry/Anchor.toml), [`Cargo.toml`](blockchain-training-registry/programs/blockchain-training-registry/Cargo.toml) |
| **Data & Locks** | PostgreSQL `17`, Redis `7-alpine` | [`docker-compose.yml`](docker-compose.yml) |

## 6. Architecture Diagram

```mermaid
flowchart TB
    Client["Client / Operator"] -->|HTTP REST :4000| Fastify["Coordinator (Fastify)"]

    subgraph Coordinator["apps/coordinator"]
        Fastify --> Modules["Workers / Jobs / Tasks / Artifacts / Models"]
        Mon["Health Monitor (15s)"]
        Sched["Scheduler Worker (5s)"]
        Recov["Task Recovery Worker (15s)"]
        Outbox["Blockchain Outbox Worker (15s)"]
    end

    Modules --> PG[("PostgreSQL 17 (:5433)")]
    Mon --> PG
    Sched --> PG
    Recov --> PG
    Outbox --> PG

    Sched --> Redis[("Redis 7 (:6379)")]
    Recov --> Redis

    Outbox -->|"Anchor RPC"| Solana["Solana Devnet (Training Registry)"]

    subgraph Worker["apps/worker"]
        Daemon["Worker Daemon (src/main.py)"] -->|HTTP Poll| Fastify
        HTTPServer["Inference Server (src/server.py :8000)"]
        Daemon --> Exec["TaskExecutor"]
        Exec --> Train["TrainingService (PEFT LoRA)"]
        Exec --> Agg["AggregationService (FedAvg)"]
        Exec --> Eval["EvaluationService (Perplexity)"]
        Exec --> Inf["InferenceService (llama.cpp)"]
        HTTPServer --> Inf
    end

    Train --> FS[("Artifact Storage (artifacts/)")]
    Agg --> FS
    Eval --> FS
```

## 7. Repository Structure

```text
decentralized-llm/
├── apps/
│   ├── coordinator/                 # Fastify control plane, DB migrations, scheduler, recovery, outbox
│   ├── worker/                      # Python worker daemon, FastAPI inference server, ML modules
│   └── dashboard/                   # Empty (NOT AVAILABLE IN WORKING COPY)
├── blockchain-training-registry/    # Solana Anchor program (Rust), IDL, deploy script, tests
├── checkpoints/                     # Empty (NOT AVAILABLE IN WORKING COPY)
├── datasets/                        # Empty (NOT AVAILABLE IN WORKING COPY)
├── docker/                          # Empty (NOT AVAILABLE IN WORKING COPY)
├── docs/                            # Detailed engineering documentation (docs/README.md)
├── infrastructure/postgres/         # Empty (NOT AVAILABLE IN WORKING COPY)
├── ml/                              # Empty (NOT AVAILABLE IN WORKING COPY)
├── shared/                          # Empty (NOT AVAILABLE IN WORKING COPY)
├── docker-compose.yml               # PostgreSQL 17 & Redis 7 infrastructure
└── README.md                        # This file
```

See [`docs/03-repository-structure.md`](docs/03-repository-structure.md) for the complete file-by-file inventory.

## 8. Component Descriptions

- **Coordinator ([`apps/coordinator/`](apps/coordinator/)):** Exposes REST APIs, runs PostgreSQL migrations (`001`–`008`), monitors worker heartbeats, transitions jobs to `running`, recovers stale tasks under Redis distributed locks, triggers FedAvg aggregation upon training completion, enforces Model Registry readiness, and processes `blockchain_outbox`. See [`docs/04-coordinator-architecture.md`](docs/04-coordinator-architecture.md).
- **Worker ([`apps/worker/`](apps/worker/)):** Detects CPU/RAM/GPU capabilities, maintains a non-blocking heartbeat thread, claims tasks via `CoordinatorClient`, runs LoRA fine-tuning, FedAvg aggregation, causal LM evaluation, and GGUF inference. See [`docs/05-worker-architecture.md`](docs/05-worker-architecture.md).
- **Blockchain Training Registry ([`blockchain-training-registry/`](blockchain-training-registry/)):** Solana Anchor program (`AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT`) storing `TrainingJob` and `TrainingRound` PDAs with authority checks and status transition enforcement. See [`docs/11-blockchain-training-registry.md`](docs/11-blockchain-training-registry.md).
- **Dashboard (`apps/dashboard/`):** `NOT AVAILABLE IN WORKING COPY`. See [`docs/06-dashboard-and-shared-modules.md`](docs/06-dashboard-and-shared-modules.md).

## 9. System Workflow

1. Infrastructure (`postgres` on `:5433`, `redis` on `:6379`) starts via Docker Compose.
2. Coordinator connects to PostgreSQL & Redis, starts Fastify on `:4000`, starts background loops (health monitor, scheduler, task recovery), and starts `BlockchainOutboxWorker`.
3. Worker detects hardware, registers via `POST /api/v1/workers/register`, launches its 15s heartbeat thread, and polls `POST /api/v1/tasks/claim`.
4. When a `training` job is submitted (`POST /api/v1/jobs`), Coordinator normalizes and partitions the dataset, writes `jobs`, `tasks`, and `blockchain_outbox` (`REGISTER_JOB`) atomically.
5. Scheduler transitions the job from `pending` to `running`; `BlockchainOutboxWorker` submits `register_training_job` to Solana Devnet.
6. Workers claim partitions, mark tasks `running`, fine-tune LoRA adapters, write `adapter_model.safetensors`, and call `/complete/:workerId`.
7. On the final training task completion, Coordinator atomically creates one `aggregation` task; a worker executes weighted FedAvg (`global_adapter.safetensors`) and completes it, transitioning the job to `completed`.

## 10. Data Flow

```mermaid
flowchart LR
    Dataset["JSON String Dataset"] -->|"normalize & round-robin partition"| Tasks["PostgreSQL tasks.payload"]
    Dataset -->|"SHA-256(JSON)"| Outbox["blockchain_outbox -> Solana TrainingJob PDA"]
    Tasks -->|"claim"| Train["Worker LoRATrainer"]
    Train -->|"writes"| Adapter["adapter_model.safetensors + SHA-256 + sampleCount"]
    Adapter -->|"completeTaskService"| ArtifactsDB["PostgreSQL artifacts"]
    ArtifactsDB -->|"ensureAggregationTask"| AggTask["Aggregation Task Payload"]
    AggTask -->|"FedAvgAggregator"| Global["global_adapter.safetensors"]
    Global -->|"completeTaskService"| ModelCheck["PostgreSQL artifacts (model_checkpoint)"]
```

Detailed sequence diagrams are in [`docs/14-data-flow-and-sequence-diagrams.md`](docs/14-data-flow-and-sequence-diagrams.md).

## 11. Prerequisites

- **Docker & Docker Compose** (for PostgreSQL 17 and Redis 7)
- **Node.js `>= 22.0.0`** and **npm**
- **Python 3** (with `pip` / virtual environment; CUDA 13.0 compatible GPU recommended for `torch==2.9.1+cu130` and `llama_cpp_python`)
- **Solana CLI & Anchor CLI (`0.32.1`) + Rust (`1.89.0`)** *(only needed for building/deploying/testing the on-chain program, plus a funded Solana keypair for Coordinator outbox transactions)*

## 12. Installation Instructions

1. **Install Coordinator dependencies:**
   ```bash
   cd apps/coordinator
   npm install
   ```
2. **Install Worker dependencies:**
   ```bash
   cd apps/worker
   python -m venv .venv
   # Activate virtual environment, then:
   pip install -r requirements-training.txt
   # (Or `pip install -r requirements.txt` for coordinator client/hardware deps only)
   ```
3. **Install Blockchain workspace dependencies (optional):**
   ```bash
   cd blockchain-training-registry
   yarn install
   ```

## 13. Environment Configuration

- **Coordinator (`apps/coordinator/src/config/env.ts`):** Requires `DATABASE_NAME`, `DATABASE_USER`, `DATABASE_PASSWORD`, and `BLOCKCHAIN_WALLET_PATH` (path to a 64-byte Solana JSON keypair). Defaults include `HOST=0.0.0.0`, `PORT=4000`, `DATABASE_HOST=localhost`, `DATABASE_PORT=5433`, `REDIS_HOST=localhost`, `REDIS_PORT=6379`, `BLOCKCHAIN_RPC_URL=https://api.devnet.solana.com`.
- **Worker (`apps/worker/src/config/settings.py`):** Uses `WORKER_` prefix (e.g., `WORKER_WORKER_ID=worker-01`, `WORKER_COORDINATOR_URL=http://localhost:4000`, `WORKER_MODEL_PATH=models/qwen2.5-1.5b-instruct-q4_k_m.gguf`, `WORKER_ARTIFACT_ROOT=artifacts`).

Full variable tables are in [`docs/18-environment-configuration.md`](docs/18-environment-configuration.md).

## 14. Docker Setup

Start PostgreSQL 17 (`:5433`) and Redis 7 (`:6379`) from the repository root:
```bash
docker compose up -d
docker compose ps
```
*(Note: `docker/` and `infrastructure/postgres/` are empty in this working copy; only PostgreSQL and Redis run in Docker Compose.)*

## 15. Coordinator Setup

From `apps/coordinator/`:
```bash
# 1. Run database migrations (001 through 008)
npm run db:migrate

# 2. Typecheck / Build
npm run typecheck
npm run build

# 3. Start in development (watch) or production mode
npm run dev
# OR:
npm start
```

## 16. Worker Setup

From `apps/worker/` (ensuring `models/qwen2.5-1.5b-instruct-q4_k_m.gguf` or `WORKER_MODEL_PATH` exists):
```bash
# Run the polling worker daemon (registers, heartbeats, claims & executes tasks)
PYTHONPATH=src python src/main.py

# Or run the standalone inference HTTP API on :8000
PYTHONPATH=src python src/server.py
```

## 17. Dashboard Setup

`NOT AVAILABLE IN WORKING COPY` — `apps/dashboard/` is currently empty in this workspace.

## 18. Blockchain Setup

From `blockchain-training-registry/`:
```bash
anchor build
anchor test
```
Target cluster is configured as `devnet` in [`Anchor.toml`](blockchain-training-registry/Anchor.toml) with program ID `AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT`.

## 19. API Overview

- **Health:** `GET /health`
- **Workers (`/api/v1/workers`):** `POST /register`, `GET /`, `GET /:workerId`, `POST /:workerId/heartbeat`
- **Jobs (`/api/v1`):** `POST /jobs`, `GET /jobs`, `GET /jobs/:jobId`
- **Tasks (`/api/v1`):** `POST /tasks`, `GET /tasks/:taskId`, `GET /jobs/:jobId/tasks`, `POST /tasks/claim`, `POST /tasks/:taskId/running/:workerId`, `POST /tasks/:taskId/complete/:workerId`, `POST /tasks/:taskId/fail/:workerId`, `POST /tasks/:taskId/requeue`
- **Artifacts (root-mounted):** `POST /artifacts`, `GET /artifacts/:artifactId`, `GET /jobs/:jobId/artifacts`, `GET /tasks/:taskId/artifacts`
- **Model Registry (`/api/v1`):** `POST /models`, `GET /models/:modelId`, `GET /models/:modelName/ready`, `PATCH /models/:modelId/status`
- **Worker HTTP Server (`:8000`):** `GET /health`, `POST /api/v1/inference`

Full schemas and response codes are documented in [`docs/13-api-reference.md`](docs/13-api-reference.md).

## 20. Database Overview

PostgreSQL schema defined in [`apps/coordinator/src/db/migrations/`](apps/coordinator/src/db/migrations):
- `workers` — Registered nodes, hardware specs, `online`/`offline` status, `last_heartbeat_at`.
- `jobs` — Job definitions (`training`, `inference`, `evaluation`), `config` JSONB, status lifecycle.
- `tasks` — Work items (`training`, `inference`, `evaluation`, `aggregation`), `payload`, `result`, retry counters, partial unique index `idx_tasks_one_aggregation_per_job`.
- `artifacts` — Produced files (`lora_adapter`, `model_checkpoint`, `evaluation_result`), `storage_uri`, `sha256`, `size_bytes`, `sample_count`.
- `model_registry` — Versioned model catalog (`registered`, `ready`, `deprecated`, `failed`) linked to `artifacts`.
- `blockchain_outbox` — Idempotent Solana event queue (`REGISTER_JOB`, `UPDATE_STATUS`, `RECORD_ROUND`).

See [`docs/12-database-design.md`](docs/12-database-design.md) for the ER diagram and constraints.

## 21. Testing

- **Coordinator (`apps/coordinator/`):** `npm test` (requires running PostgreSQL, Redis, and Solana wallet/RPC for integration tests; see [`docs/17-testing-strategy.md`](docs/17-testing-strategy.md)).
- **Worker (`apps/worker/`):**
  - `PYTHONPATH=src pytest test_fedavg.py`
  - `PYTHONPATH=src python test_training.py`
  - `PYTHONPATH=src python test_inference.py`
- **Blockchain (`blockchain-training-registry/`):** `anchor test` (`yarn run ts-mocha -p ./tsconfig.json -t 1000000 "tests/**/*.ts"`).

## 22. Troubleshooting

Common issues (port `5433` vs `5432`, missing GGUF model on worker boot, Model Registry gating returning 500 on inference job creation, shared filesystem requirement for FedAvg, `$HOME` on Windows for Solana tests) are documented in [`docs/19-troubleshooting.md`](docs/19-troubleshooting.md).

## 23. Security Considerations

- **Implemented:** Zod & Pydantic input validation, parameterized `pg` queries, `@fastify/helmet`, `@fastify/cors` (`origin: false`), `@fastify/rate-limit`, Lua-verified Redis lock release, `_safe_path_component()` in training/aggregation services, and on-chain `Signer` + `authority` checks.
- **Gaps:** No authentication/authorization on Coordinator or Worker HTTP APIs; local `storageUri` paths are not sandboxed in `AggregationService`; `AggregationService` does not re-verify payload `sha256` before loading `.safetensors`. See [`docs/15-security-architecture.md`](docs/15-security-architecture.md).

## 24. Known Limitations

1. `TaskExecutor._execute_inference` in `apps/worker/src/tasks/executor.py` passes `model_name` instead of `model` to `InferenceRequest` and calls `.generate()` instead of `.infer()`.
2. `buildTaskPayload()` in `apps/coordinator/src/modules/jobs/job.service.ts` does not promote `config.lora` to top-level `payload.lora` expected by `TrainingService`.
3. `UPDATE_STATUS` and `RECORD_ROUND` outbox events are implemented in `BlockchainOutboxProcessor` and the Anchor program, but not yet enqueued by Coordinator job/task lifecycle transitions.
4. Multi-worker FedAvg assumes a shared filesystem accessible at identical `storageUri` paths.
5. `recoverTimedOutTasks()` does not call `reconcileJobStatus()` when a timed-out task hits `max_attempts`.

See [`docs/20-limitations-and-technical-decisions.md`](docs/20-limitations-and-technical-decisions.md) for the complete list.

## 25. Future Development Directions

- Fix the `TaskExecutor._execute_inference` signature mismatch and lazily load `LlamaCppEngine`.
- Enqueue `UPDATE_STATUS` and `RECORD_ROUND` events into `blockchain_outbox` across the training lifecycle and automate `model_registry` promotion post-aggregation.
- Introduce HTTP or object-storage artifact transfer so workers do not require a shared filesystem.
- Add API authentication, worker identity verification, and complete the web dashboard (`apps/dashboard/`).
