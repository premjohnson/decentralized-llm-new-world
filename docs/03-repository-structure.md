# 03 — Repository Structure

## 1. Top-Level Layout

This inventory reflects the project files and directories inspected in the Windows working copy at:

`C:\Users\LINA\Documents\decentralized-llm`

The primary tree contains only non-empty directories and relevant files. Empty directories and files are documented separately to preserve repository analysis information.

```text
decentralized-llm/
├── .gitignore
├── README.md
├── docker-compose.yml
│
├── apps/
│   ├── coordinator/
│   └── worker/
│
├── blockchain-training-registry/
│
└── docs/
```

## 2. Detailed Component Inventories

### 2.1 Coordinator — `apps/coordinator/`

The coordinator is a Node.js and TypeScript application built using Fastify. It manages workers, jobs, tasks, scheduling, artifacts, models, and blockchain integration.

| Path | Role / Contents | Status |
|---|---|---|
| `apps/coordinator/.env` | Local environment configuration (506 B) | INTENTIONALLY EXCLUDED / SECURITY-RESTRICTED |
| `apps/coordinator/package.json` | Dependencies including Fastify, PostgreSQL, ioredis, Zod, Anchor, Solana Web3.js, Pino, and TSX | VERIFIED IMPLEMENTATION |
| `apps/coordinator/tsconfig.json` | Strict ES2022 / NodeNext TypeScript configuration | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/server.ts` | Process bootstrap, database and Redis initialization, Fastify startup, BlockchainOutboxWorker, graceful shutdown | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/app.ts` | Fastify instance, security plugins, route registration, background timers | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/config/env.ts` | Zod environment schema validation | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/db/pool.ts` | PostgreSQL Pool setup, connection check, shutdown | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/db/transaction.ts` | `withTransaction` helper using BEGIN, COMMIT, and ROLLBACK | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/db/migrate.ts` | Custom SQL migration runner using `schema_migrations` | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/db/migrations/001..008*.sql` | Eight incremental SQL migrations | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/redis/client.ts` | ioredis client lifecycle helpers | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/redis/lock.ts` | Distributed locks using `SET EX NX` and Lua-based release | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/modules/workers/*` | Worker schemas, routes, services, repository, and monitoring | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/modules/jobs/*` | Job, task, and task recovery schemas, routes, services, repositories, and recovery worker | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/modules/scheduler/*` | Scheduler worker, service, and repository | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/modules/artifacts/*` | Artifact schemas, routes, services, and repository | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/modules/models/*` | Model schemas, routes, services, and repository | VERIFIED IMPLEMENTATION |
| `apps/coordinator/src/modules/blockchain/*` | Blockchain types, cryptography, client, service, outbox repository, processor, worker, and IDL | VERIFIED IMPLEMENTATION |
| `apps/coordinator/test/*.test.ts` | 17 test files using Node.js `node:test` | VERIFIED IMPLEMENTATION |

#### Empty or unavailable coordinator directories

The following directories were observed as empty in the working copy and are excluded from the primary project tree.

| Path | Observation |
|---|---|
| `apps/coordinator/src/modules/aggregation/` | Empty directory |
| `apps/coordinator/src/modules/health/` | Empty directory; health route is implemented inline in `app.ts` |
| `apps/coordinator/src/infrastructure/` | Empty directory |
| `apps/coordinator/src/middleware/` | Empty directory |

Their absence from the primary tree does not establish that related functionality is absent from the overall system.

### 2.2 Worker — `apps/worker/`

The worker is a Python-based application responsible for communicating with the coordinator and executing machine learning, inference, training, aggregation, and evaluation tasks.

| Path | Role / Contents | Status |
|---|---|---|
| `apps/worker/requirements.txt` | Core daemon dependencies: httpx, pydantic, pydantic-settings, psutil | VERIFIED IMPLEMENTATION |
| `apps/worker/requirements-training.txt` | ML/API/CUDA dependencies, including Torch 2.9.1+cu130, Transformers, PEFT, llama-cpp-python, and FastAPI | VERIFIED IMPLEMENTATION |
| `apps/worker/src/main.py` | Worker daemon entry point, registration, heartbeat thread, task polling loop | VERIFIED IMPLEMENTATION |
| `apps/worker/src/server.py` | Uvicorn launcher for standalone FastAPI inference server | VERIFIED IMPLEMENTATION |
| `apps/worker/src/config/settings.py` | Pydantic Settings with `WORKER_` environment prefix | VERIFIED IMPLEMENTATION |
| `apps/worker/src/hardware/detector.py` | CPU, memory, OS, architecture, and NVIDIA GPU detection | VERIFIED IMPLEMENTATION |
| `apps/worker/src/coordinator/client.py` | Synchronous httpx REST client for Coordinator API | VERIFIED IMPLEMENTATION |
| `apps/worker/src/tasks/executor.py` | Task dispatcher for inference, training, aggregation, and evaluation | VERIFIED IMPLEMENTATION |
| `apps/worker/src/api/{app,schema}.py` | FastAPI inference server with `/health` and `/api/v1/inference` | VERIFIED IMPLEMENTATION |
| `apps/worker/src/inference/{engine,service,types}.py` | LlamaCppEngine, InferenceService, and supporting dataclasses | VERIFIED IMPLEMENTATION |
| `apps/worker/src/training/{service,trainer,dataset,checkpoint,metrics}.py` | LoRA training pipeline using PEFT and Hugging Face Trainer | VERIFIED IMPLEMENTATION |
| `apps/worker/src/aggregation/{service,fedavg,types}.py` | Weighted FedAvg implementation over `.safetensors` LoRA weights | VERIFIED IMPLEMENTATION |
| `apps/worker/src/evaluation/{service,evaluator,types,__init__}.py` | Causal language model loss and perplexity evaluation | VERIFIED IMPLEMENTATION |
| `apps/worker/test_{fedavg,inference,training}.py` | Unit tests and smoke-test scripts | VERIFIED IMPLEMENTATION |
| `apps/worker/models/qwen2.5-1.5b-instruct-q4_k_m.gguf` | Quantized GGUF model binary (~1.12 GB) | VERIFIED BINARY PRESENT |
| `apps/worker/artifacts/` | Runtime output from previous training, aggregation, and evaluation runs | GENERATED ARTIFACTS |
| `apps/worker/checkpoints/` | Runtime model checkpoints | GENERATED ARTIFACTS |

#### Empty or unavailable worker files

| Path | Observation |
|---|---|
| `apps/worker/README.md` | Empty file (0 B); excluded from the primary tree |

### 2.3 Blockchain Training Registry — `blockchain-training-registry/`

This component contains the Solana Anchor smart contract responsible for recording and managing training-related information on-chain.

| Path | Role / Contents | Status |
|---|---|---|
| `Anchor.toml` | Anchor configuration, Devnet cluster, configured program ID | VERIFIED IMPLEMENTATION |
| `Cargo.toml` | Rust workspace configuration | VERIFIED IMPLEMENTATION |
| `rust-toolchain.toml` | Rust toolchain configuration (1.89.0) | VERIFIED CONFIGURATION |
| `package.json` | Anchor JavaScript/TypeScript test dependencies | VERIFIED IMPLEMENTATION |
| `tsconfig.json` | TypeScript configuration | VERIFIED IMPLEMENTATION |
| `programs/blockchain-training-registry/Cargo.toml` | Program crate configuration with anchor-lang 0.32.1 | VERIFIED IMPLEMENTATION |
| `programs/blockchain-training-registry/src/lib.rs` | Anchor instructions: `register_training_job`, `record_training_round`, `update_training_status` | VERIFIED IMPLEMENTATION |
| `migrations/deploy.ts` | Anchor migration template | VERIFIED FILE |
| `tests/blockchain-training-registry.ts` | Anchor Mocha/Chai test suite | VERIFIED IMPLEMENTATION |
| `.anchor/program-logs/*.log` | Recorded execution logs | GENERATED LOGS |

#### Empty or unavailable blockchain directories

| Path | Observation |
|---|---|
| `blockchain-training-registry/app/` | Empty directory; excluded from the primary tree |

## 3. Other Empty or Unavailable Repository Locations

The following paths were observed as empty in the inspected working copy.

They are intentionally omitted from the primary directory tree but retained here for repository inventory completeness.

| Path | Observation |
|---|---|
| `.env.example` | Empty file (0 B) |
| `apps/dashboard/` | Empty directory |
| `checkpoints/` | Empty directory at repository root |
| `datasets/` | Empty directory |
| `docker/` | Empty directory |
| `infrastructure/postgres/` | Empty directory |
| `ml/aggregation/` | Empty directory |
| `ml/evaluation/` | Empty directory |
| `ml/models/` | Empty directory |
| `ml/training/` | Empty directory |
| `shared/crypto/` | Empty directory |
| `shared/schemas/` | Empty directory |

The presence of an empty directory does not prove that its corresponding subsystem is unimplemented. It only describes the inspected working copy.

## 4. Repository Structure Interpretation

The inspected repository contains three primary implementation areas:

1. **Coordinator:** TypeScript/Fastify backend responsible for worker coordination, scheduling, job management, persistence, and blockchain integration.
2. **Worker:** Python application responsible for hardware detection, distributed task execution, model inference, training, aggregation, and evaluation.
3. **Blockchain Training Registry:** Solana Anchor program that provides on-chain training job and training-round record management.

The `docs/` directory contains the project's technical documentation.

The root-level `docker-compose.yml` provides PostgreSQL 17 and Redis 7 service definitions.

## 5. Important Repository Analysis Notes

- The inspected directory is a Windows working copy of a project originally developed in WSL.
- Certain files were intentionally excluded for security and privacy reasons.
- Environment secrets were not inspected or included in this inventory.
- Empty directories and files were removed from the primary structural representation, but their paths and observations are preserved in this document.
- Generated model files, logs, artifacts, and checkpoints are distinguished from source-code implementation.
- This inventory describes the available working copy and should not be interpreted as proof that the original WSL repository contains the same files.
- Features must be evaluated against available implementation evidence rather than inferred from missing directories.

**Repository analysis principle:** An empty or excluded directory is an observation about the working copy, not sufficient evidence that a feature does not exist in the original project.