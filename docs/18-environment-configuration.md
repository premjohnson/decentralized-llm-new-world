# 18 — Environment Configuration

This document lists all configuration variables declared in source schemas and safe configuration templates.

> **Security Exclusion Notice:** `apps/coordinator/.env` exists in the working copy (**INTENTIONALLY EXCLUDED / SECURITY-RESTRICTED**) and was **not read**. Root `.env.example` is empty (`0 B`). All Coordinator variables below are derived strictly from the Zod schema in `apps/coordinator/src/config/env.ts`.

---

## 1. Coordinator Environment (`apps/coordinator/src/config/env.ts`)

Parsed at startup via `import "dotenv/config"` and `envSchema.parse(process.env)`.

| Variable | Type / Validation | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `NODE_ENV` | `"development" \| "test" \| "production"` | `"development"` | Controls log verbosity (`info` in prod, `debug` otherwise) and disables background interval workers in `"test"`. |
| `HOST` | `string` | `"0.0.0.0"` | Fastify bind address. |
| `PORT` | integer (`1..65535`) | `4000` | Fastify HTTP listen port. |
| `WORKER_HEARTBEAT_TIMEOUT_SECONDS` | positive integer | `45` | Elapsed seconds since `last_heartbeat_at` before a worker is marked `offline`. |
| `WORKER_HEALTH_CHECK_INTERVAL_SECONDS` | positive integer | `15` | Polling interval for `worker.monitor.ts`. |
| `TASK_RECOVERY_TIMEOUT_SECONDS` | positive integer | `300` | Seconds before an `assigned`/`running` task is considered stale and recovered. |
| `TASK_RECOVERY_INTERVAL_SECONDS` | positive integer | `15` | Polling interval for `task.recovery.worker.ts`. |
| `DATABASE_HOST` | `string` | `"localhost"` | PostgreSQL host. |
| `DATABASE_PORT` | integer (`1..65535`) | `5433` | PostgreSQL port (matches `docker-compose.yml` mapped port `5433:5432`). |
| `DATABASE_NAME` | non-empty `string` | **Required** | PostgreSQL database name (in `docker-compose.yml`: `decentralized_llm`). |
| `DATABASE_USER` | non-empty `string` | **Required** | PostgreSQL user (in `docker-compose.yml`: `llm_app`). |
| `DATABASE_PASSWORD` | non-empty `string` | **Required** | PostgreSQL password (must be supplied via environment/`.env`). |
| `DATABASE_POOL_MAX` | positive integer | `10` | Maximum `pg.Pool` connections. |
| `REDIS_HOST` | `string` | `"localhost"` | Redis host. |
| `REDIS_PORT` | integer (`1..65535`) | `6379` | Redis port. |
| `REDIS_DATABASE` | integer (`>= 0`) | `0` | Redis database index. |
| `BLOCKCHAIN_RPC_URL` | valid URL | `"https://api.devnet.solana.com"` | Solana RPC endpoint used by `BlockchainClient`. |
| `BLOCKCHAIN_WALLET_PATH` | non-empty `string` | **Required** | Filesystem path to the 64-byte Solana JSON authority keypair file (never store the key itself in `.env`). |

### Additional Test-Only Variables (`apps/coordinator/test/`)
`blockchain.client.test.ts` and `blockchain.devnet.integration.test.ts` also read:
- `SOLANA_RPC_URL` (fallback `"https://api.devnet.solana.com"`)
- `SOLANA_WALLET_PATH` (fallback `"${process.env.HOME}/.config/solana/id.json"`)

---

## 2. Worker Environment (`apps/worker/src/config/settings.py`)

Loaded via `pydantic_settings.BaseSettings` with `env_prefix="WORKER_"` and `env_file=".env"`.

| Environment Variable | Field | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `WORKER_WORKER_ID` | `worker_id` | `"worker-01"` | Unique identifier sent during registration and task claims. |
| `WORKER_COORDINATOR_URL` | `coordinator_url` | `"http://localhost:4000"` | Coordinator base URL. |
| `WORKER_HEARTBEAT_INTERVAL_SECONDS` | `heartbeat_interval_seconds` | `15` | Heartbeat frequency and task poll wait interval. |
| `WORKER_WORKER_HOST` | `worker_host` | `"0.0.0.0"` | Bind host for standalone `src/server.py` FastAPI server. |
| `WORKER_WORKER_PORT` | `worker_port` | `8000` | Listen port for standalone `src/server.py` FastAPI server. |
| `WORKER_MODEL_NAME` | `model_name` | `"qwen2.5-1.5b-instruct-q4_k_m"` | Expected model identifier for standalone inference API and fallback task model name. |
| `WORKER_MODEL_PATH` | `model_path` | `"models/qwen2.5-1.5b-instruct-q4_k_m.gguf"` | Local filesystem path to the `.gguf` model required by `LlamaCppEngine` at startup. |
| `WORKER_CONTEXT_SIZE` | `context_size` | `2048` | `n_ctx` passed to `llama_cpp.Llama`. |
| `WORKER_GPU_LAYERS` | `gpu_layers` | `-1` | `n_gpu_layers` (`-1` offloads all layers when GPU support is built into `llama_cpp_python`). |
| `WORKER_ARTIFACT_ROOT` | `artifact_root` | `"artifacts"` | Root directory for worker-generated training adapters and FedAvg outputs. |

---

## 3. Docker Compose & Anchor Configuration

- **`docker-compose.yml`**: Configures `postgres` (`POSTGRES_DB: decentralized_llm`, `POSTGRES_USER: llm_app`, and `POSTGRES_PASSWORD` for local dev on port `5433:5432`) and `redis` on `6379:6379`.
- **`blockchain-training-registry/Anchor.toml`**:
  - `[provider]`: `cluster = "devnet"`, `wallet = "~/.config/solana/id.json"`
  - `[programs.devnet]`: `blockchain_training_registry = "AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT"`
