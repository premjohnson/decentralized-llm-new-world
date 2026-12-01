# 03 — Repository Structure

## Top-Level Layout

This inventory reflects all directories and source/configuration files observed in the working copy at `c:\Users\LINA\Documents\decentralized-llm`.

```text
decentralized-llm/
├── .env.example                                  # Empty (0 B) — NOT AVAILABLE IN WORKING COPY
├── .gitignore                                    # Git ignore rules (env, node, python, *.gguf, *.safetensors, artifacts)
├── README.md                                     # Root project documentation
├── docker-compose.yml                            # PostgreSQL 17 & Redis 7 service definitions
├── apps/
│   ├── coordinator/                              # Node.js / TypeScript Fastify Coordinator (VERIFIED IMPLEMENTATION)
│   ├── worker/                                   # Python ML & Inference Worker (VERIFIED IMPLEMENTATION)
│   └── dashboard/                                # Empty directory — NOT AVAILABLE IN WORKING COPY
├── blockchain-training-registry/                 # Solana Anchor Rust smart contract & tests (VERIFIED IMPLEMENTATION)
├── checkpoints/                                  # Empty directory — NOT AVAILABLE IN WORKING COPY
├── datasets/                                     # Empty directory — NOT AVAILABLE IN WORKING COPY
├── docker/                                       # Empty directory — NOT AVAILABLE IN WORKING COPY
├── docs/                                         # Technical documentation (generated/updated in this workspace)
├── infrastructure/
│   └── postgres/                                 # Empty directory — NOT AVAILABLE IN WORKING COPY
├── ml/
│   ├── aggregation/                              # Empty directory — NOT AVAILABLE IN WORKING COPY
│   ├── evaluation/                               # Empty directory — NOT AVAILABLE IN WORKING COPY
│   ├── models/                                   # Empty directory — NOT AVAILABLE IN WORKING COPY
│   └── training/                                 # Empty directory — NOT AVAILABLE IN WORKING COPY
└── shared/
    ├── crypto/                                   # Empty directory — NOT AVAILABLE IN WORKING COPY
    └── schemas/                                  # Empty directory — NOT AVAILABLE IN WORKING COPY
```

## Detailed Component Inventories

### 1. Coordinator (`apps/coordinator/`)

| Path | Role / Contents | Status |
| :--- | :--- | :--- |
| `apps/coordinator/.env` | Local environment config (506 B) | **INTENTIONALLY EXCLUDED / SECURITY-RESTRICTED** (not read) |
| `apps/coordinator/package.json` | Dependencies (`fastify`, `pg`, `ioredis`, `zod`, `@coral-xyz/anchor`, `@solana/web3.js`, `pino`, `tsx`) & scripts | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/tsconfig.json` | Strict ES2022 / `NodeNext` TypeScript config | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/server.ts` | Process bootstrap: DB, Redis, Fastify, `BlockchainOutboxWorker`, graceful shutdown | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/app.ts` | Fastify instance, security plugins, route registration, background timers | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/config/env.ts` | Zod environment schema validation | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/db/pool.ts` | PostgreSQL `Pool` setup, connection check, close | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/db/transaction.ts` | `withTransaction` helper (`BEGIN`/`COMMIT`/`ROLLBACK`) | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/db/migrate.ts` | Custom SQL migration runner (`schema_migrations` table) | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/db/migrations/001..008*.sql` | 8 incremental SQL migrations | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/redis/client.ts` | `ioredis` client lifecycle helpers | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/redis/lock.ts` | Distributed lock (`acquireLock` with `SET EX NX`, `releaseLock` via Lua) | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/modules/workers/*` | `worker.{schema,routes,service,repository,monitor}.ts` | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/modules/jobs/*` | `job.{schema,routes,service,repository}.ts`, `task.{schema,routes,service,repository}.ts`, `task.recovery.{worker,service,repository}.ts` | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/modules/scheduler/*` | `scheduler.{worker,service,repository}.ts` | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/modules/artifacts/*` | `artifact.{schema,routes,service,repository}.ts` | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/modules/models/*` | `model.{schema,routes,service,repository}.ts` | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/modules/blockchain/*` | `blockchain.{types,crypto,client,service,outbox.repository,outbox.processor,outbox.worker}.ts`, `idl/blockchain_training_registry.json` | **VERIFIED IMPLEMENTATION** |
| `apps/coordinator/src/modules/aggregation/` | Empty directory | **NOT AVAILABLE IN WORKING COPY** |
| `apps/coordinator/src/modules/health/` | Empty directory (health route is inline in `app.ts`) | **NOT AVAILABLE IN WORKING COPY** |
| `apps/coordinator/src/infrastructure/` | Empty directory | **NOT AVAILABLE IN WORKING COPY** |
| `apps/coordinator/src/middleware/` | Empty directory | **NOT AVAILABLE IN WORKING COPY** |
| `apps/coordinator/test/*.test.ts` | 17 test files using `node:test` | **VERIFIED IMPLEMENTATION** |

### 2. Worker (`apps/worker/`)

| Path | Role / Contents | Status |
| :--- | :--- | :--- |
| `apps/worker/README.md` | Empty (0 B) | **NOT AVAILABLE IN WORKING COPY** |
| `apps/worker/requirements.txt` | Core daemon deps (`httpx`, `pydantic`, `pydantic-settings`, `psutil`) | **VERIFIED IMPLEMENTATION** |
| `apps/worker/requirements-training.txt` | Full pinned ML/API/CUDA deps (`torch==2.9.1+cu130`, `transformers`, `peft`, `llama_cpp_python`, `fastapi`, etc.) | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/main.py` | Worker daemon entrypoint, registration, heartbeat thread, task polling loop | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/server.py` | Uvicorn launcher for standalone FastAPI inference server | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/config/settings.py` | Pydantic `Settings` (`WORKER_` env prefix) | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/hardware/detector.py` | CPU, memory, OS/arch, and `nvidia-smi` GPU detection | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/coordinator/client.py` | Synchronous `httpx` REST client for Coordinator API | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/tasks/executor.py` | Task dispatcher (`inference`, `training`, `aggregation`, `evaluation`) | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/api/{app,schema}.py` | FastAPI inference server (`/health`, `/api/v1/inference`) | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/inference/{engine,service,types}.py` | `LlamaCppEngine`, `InferenceService`, dataclasses | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/training/{service,trainer,dataset,checkpoint,metrics}.py` | LoRA training pipeline with PEFT & Hugging Face `Trainer` | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/aggregation/{service,fedavg,types}.py` | Weighted FedAvg over `.safetensors` LoRA weights | **VERIFIED IMPLEMENTATION** |
| `apps/worker/src/evaluation/{service,evaluator,types,__init__}.py` | Causal LM loss & perplexity evaluator | **VERIFIED IMPLEMENTATION** |
| `apps/worker/test_{fedavg,inference,training}.py` | Unit tests and smoke scripts | **VERIFIED IMPLEMENTATION** |
| `apps/worker/models/qwen2.5-1.5b-instruct-q4_k_m.gguf` | Quantized GGUF model binary (~1.12 GB) | **VERIFIED IMPLEMENTATION** (binary present) |
| `apps/worker/artifacts/` & `apps/worker/checkpoints/` | Runtime output from prior local training/aggregation/evaluation runs | **VERIFIED IMPLEMENTATION** (generated artifacts) |

### 3. Blockchain Training Registry (`blockchain-training-registry/`)

| Path | Role / Contents | Status |
| :--- | :--- | :--- |
| `Anchor.toml` | Anchor config (`devnet` cluster, program ID `AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT`) | **VERIFIED IMPLEMENTATION** |
| `Cargo.toml`, `rust-toolchain.toml`, `package.json`, `tsconfig.json` | Rust 1.89.0 workspace & Anchor JS/TS test toolchain (`@coral-xyz/anchor ^0.32.1`) | **VERIFIED IMPLEMENTATION** |
| `programs/blockchain-training-registry/Cargo.toml` | Program crate config (`anchor-lang = "0.32.1"`) | **VERIFIED IMPLEMENTATION** |
| `programs/blockchain-training-registry/src/lib.rs` | Solana Anchor smart contract (`register_training_job`, `record_training_round`, `update_training_status`) | **VERIFIED IMPLEMENTATION** |
| `migrations/deploy.ts` | Default Anchor migration template | **VERIFIED IMPLEMENTATION** |
| `tests/blockchain-training-registry.ts` | Anchor Mocha/Chai test suite | **VERIFIED IMPLEMENTATION** |
| `.anchor/program-logs/*.log` | Recorded Devnet/localnet execution logs | **VERIFIED IMPLEMENTATION** |
| `app/` | Empty directory | **NOT AVAILABLE IN WORKING COPY** |
