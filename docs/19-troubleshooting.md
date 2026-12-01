# 19 — Troubleshooting

Every scenario below is grounded in actual startup checks, error messages, and configuration behavior observed in the codebase.

---

## 1. Coordinator Fails to Start: Missing Env Vars or Wallet File
- **Symptom:** `ZodError` at startup from `apps/coordinator/src/config/env.ts` or `ENOENT` / `"Blockchain wallet must contain a valid 64-byte Solana secret key"` in `BlockchainClient` (`src/server.ts`).
- **Cause:** `DATABASE_NAME`, `DATABASE_USER`, `DATABASE_PASSWORD`, and `BLOCKCHAIN_WALLET_PATH` are all required in `env.ts`. `server.ts` instantiates `BlockchainClient` synchronously during startup, reading `BLOCKCHAIN_WALLET_PATH` from disk.
- **Resolution:** Ensure `apps/coordinator/.env` (or process environment) defines all required variables and `BLOCKCHAIN_WALLET_PATH` points to an existing 64-byte JSON keypair array.

## 2. PostgreSQL Connection Refused (`5432` vs `5433`)
- **Symptom:** `checkDatabaseConnection()` fails at Coordinator startup or during `npm run db:migrate`.
- **Cause:** `docker-compose.yml` maps PostgreSQL to host port **`5433`** (`"5433:5432"`), not the default `5432`.
- **Resolution:** Ensure `docker compose up -d` is running (`decentralized-llm-postgres` healthy) and `DATABASE_PORT=5433`.

## 3. Worker Fails Immediately on Startup: `FileNotFoundError: GGUF model not found`
- **Symptom:** `apps/worker/src/main.py` or `apps/worker/src/server.py` exits with `FileNotFoundError: GGUF model not found: ...` from `LlamaCppEngine.__init__()` (`src/inference/engine.py`).
- **Cause:** Both `TaskExecutor.__init__()` and `api.app.create_app()` eagerly load `settings.model_path` (default `models/qwen2.5-1.5b-instruct-q4_k_m.gguf`) relative to the current working directory.
- **Resolution:** Run Python from `apps/worker/` (where `models/qwen2.5-1.5b-instruct-q4_k_m.gguf` exists) or set `WORKER_MODEL_PATH` to the GGUF file path.

## 4. Inference Job Rejected (`500` / `"Model '...' is not ready for inference."`)
- **Symptom:** `POST /api/v1/jobs` with `jobType: "inference"` fails.
- **Cause:** `createJobService()` (`job.service.ts`) enforces that `modelName` must have at least one entry in `model_registry` with `status = 'ready'`. (Because `job.routes.ts` does not catch this `Error`, Fastify returns HTTP `500` instead of `409`/`400`.)
- **Resolution:** Register an artifact via `POST /api/v1/models` and transition it to `ready` via `PATCH /api/v1/models/:modelId/status`.

## 5. Daemon Inference Task Fails Immediately (`TypeError` / `AttributeError`)
- **Symptom:** An `inference` task claimed by `apps/worker/src/main.py` fails and reports an error back to `POST /api/v1/tasks/:taskId/fail/:workerId`.
- **Cause:** Known interface mismatch in `apps/worker/src/tasks/executor.py` (`_execute_inference` passes `model_name=...` to `InferenceRequest` which expects `model=...`, and calls `inference_service.generate()` instead of `infer()`).
- **Resolution:** Use the standalone Worker HTTP server (`src/server.py` -> `POST /api/v1/inference`) for inference until `executor.py` is updated (do not modify source code during read-only inspection).

## 6. Aggregation Task Fails: `FileNotFoundError: Aggregation artifact not found`
- **Symptom:** Training tasks succeed, Coordinator creates an `aggregation` task, and the worker fails the aggregation task with `FileNotFoundError`.
- **Cause:** `TrainingService` records `storageUri` as an absolute local path (`checkpoint_file.resolve()`). If the aggregation task is claimed by a different host (or container without a shared volume), the local path is inaccessible.
- **Resolution:** Run training and aggregation workers on the same host or mount a shared artifact directory at the exact same absolute path across workers.

## 7. Blockchain Outbox Events Stay `pending` with `last_error`
- **Symptom:** Training jobs register in PostgreSQL, but `blockchain_outbox` rows remain `pending` with `attempts > 0` and `last_error` populated.
- **Cause:** `BlockchainOutboxProcessor` caught an RPC error, insufficient Devnet SOL balance, or missing wallet/program error and rescheduled the event (`available_at = NOW() + 30s`).
- **Resolution:** Check `blockchain_outbox.last_error` in PostgreSQL, verify `BLOCKCHAIN_RPC_URL` reachability, and verify the authority wallet has Devnet SOL.

## 8. `blockchain.client.test.ts` Fails on Windows (`$HOME` Undefined)
- **Symptom:** Running Coordinator tests on Windows PowerShell throws when `SOLANA_WALLET_PATH` is unset.
- **Cause:** `test/blockchain.client.test.ts` and `test/blockchain.devnet.integration.test.ts` fall back to `` `${process.env.HOME}/.config/solana/id.json` ``, and `HOME` is typically unset on Windows (WSL uses `HOME`).
- **Resolution:** Set `SOLANA_WALLET_PATH` explicitly when running tests outside WSL, or run in WSL where `~/.config/solana/id.json` exists.
