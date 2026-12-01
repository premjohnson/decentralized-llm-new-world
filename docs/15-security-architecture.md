# 15 — Security Architecture

This security review strictly separates controls verified in code from partial controls, potential vulnerabilities, and areas that could not be inspected in this working copy.

---

## 1. Implemented Controls (**VERIFIED IMPLEMENTATION**)

- **Strict Input Schema Validation**:
  - Coordinator uses Zod (`worker.schema.ts`, `job.schema.ts`, `task.schema.ts`, `artifact.schema.ts`, `model.schema.ts`, `env.ts`) to validate UUIDs, lengths, regex character sets (`workerId`), numeric bounds, SHA-256 hex format (`/^[a-fA-F0-9]{64}$/`), and enum values.
  - Worker standalone HTTP API uses Pydantic (`api/schema.py`) with bounds on `max_tokens` (`1..4096`) and `temperature` (`0.0..2.0`).
- **Parameterized SQL Queries**:
  - Every query in `apps/coordinator/src/` uses `pg` positional parameters (`$1`, `$2`, ...)—no string-concatenated SQL values were found.
- **HTTP Security Middleware (`apps/coordinator/src/app.ts`)**:
  - `@fastify/helmet` sets defensive HTTP headers.
  - `@fastify/cors` sets `origin: false` (disables browser CORS).
  - `@fastify/rate-limit` caps clients at `100` requests per minute.
- **Path Traversal Prevention (`apps/worker/src/training/service.py`, `aggregation/service.py`)**:
  - `_safe_path_component()` rejects `.`, `..`, `/`, and `\` in `job_id`, `task_id`, and `worker_id` before constructing artifact directories.
- **Secret Handling Separation (`apps/coordinator/src/config/env.ts`, `.gitignore`)**:
  - `env.ts` configures `BLOCKCHAIN_WALLET_PATH` as a filesystem path rather than storing the Solana private key directly in `.env`.
  - `.gitignore` excludes `.env`, `.env.*` (except `!.env.example`), and model/checkpoint binaries.
- **On-Chain Authority & State Checks (`lib.rs`)**:
  - `record_training_round` and `update_training_status` enforce `require_keys_eq!(job.authority, ctx.accounts.authority.key(), RegistryError::Unauthorized)` with `authority: Signer<'info>`.
  - Strict status transition validation (`is_valid_status_transition`) prevents re-opening `Completed` or `Failed` jobs.
- **Safe Distributed Lock Release (`src/redis/lock.ts`)**:
  - `releaseLock()` executes an atomic Lua `GET` + `DEL` script comparing the random UUID `token`, preventing one instance from deleting an expired lock re-acquired by another instance.

---

## 2. Partially Implemented Controls (**PARTIALLY VERIFIED**)

- **Worker Ownership Check on Task Updates (`task.repository.ts`)**:
  - `markTaskRunning`, `markTaskCompleted`, and `markTaskFailed` check `WHERE task_id = $1 AND worker_id = $2`. However, `workerId` is supplied unauthenticated in the URL/body (`:workerId`), so this acts as an operational consistency guard rather than cryptographic identity enforcement.
- **Artifact Integrity Hashing**:
  - Workers compute SHA-256 on produced adapters and evaluations, and Coordinator validates the 64-hex format and stores `sha256` in `artifacts`. However, `AggregationService` does not verify the on-disk `.safetensors` file hash against the payload `sha256` prior to loading.
- **Path Sanitization Inconsistency**:
  - `TrainingService` and `AggregationService` apply `_safe_path_component()`, but `EvaluationService.execute()` (`apps/worker/src/evaluation/service.py`) constructs `output_dir` directly from `job_id`, `task_id`, and `worker_id` without calling `_safe_path_component()`.

---

## 3. Potential Security Concerns (**VERIFIED IMPLEMENTATION** Gaps)

1. **No Authentication or Authorization on Coordinator & Worker HTTP APIs**:
   - None of the Coordinator routes (`/api/v1/workers/*`, `/api/v1/jobs/*`, `/api/v1/tasks/*`, `/artifacts/*`, `/api/v1/models/*`) or Worker API (`POST /api/v1/inference`) enforce API keys, JWTs, mTLS, or worker signatures. Any caller with network reachability can register workers, claim tasks, submit forged results/artifacts, or submit jobs.
2. **Arbitrary `storageUri` Acceptance & Local File Read Risk**:
   - `POST /artifacts` and `completeTaskService` accept any non-empty string for `storageUri`. `AggregationService` reads `Path(path)` directly from local disk without restricting paths to `settings.artifact_root`. A malicious or compromised task payload could attempt to read arbitrary `.safetensors` paths on the worker host.
3. **Unauthenticated Model Loading (`AutoModelForCausalLM.from_pretrained`)**:
   - `LoRATrainer` and `ModelEvaluator` pass `modelName` directly from the job payload to Hugging Face `from_pretrained()`, allowing arbitrary public model downloads (disk/bandwidth exhaustion) if job creation is exposed to untrusted users.
4. **Development Database Credentials in `docker-compose.yml`**:
   - `docker-compose.yml` contains hardcoded local development database credentials (`POSTGRES_USER`, `POSTGRES_PASSWORD`); these must be overridden or replaced with secret injection in non-local environments.
5. **Single Authority Keypair for All On-Chain Writes**:
   - Coordinator uses one Solana authority keypair (`BLOCKCHAIN_WALLET_PATH`) for all jobs; compromise of that host/keypair allows unauthorized status updates on any job created by that authority.
6. **Unhandled Error Leakage / 500s on Domain Errors**:
   - Several domain errors in `job.routes.ts` (model not ready) and `task.routes.ts` (`failTaskService` throwing on invalid state) are not mapped to 4xx responses, causing Fastify's default 500 handler to run.

---

## 4. Areas That Cannot Be Verified

- **Actual Secret Values & Wallet Permissions**: `apps/coordinator/.env` (**INTENTIONALLY EXCLUDED / SECURITY-RESTRICTED**) and the Solana wallet keypair file (`~/.config/solana/id.json` / `BLOCKCHAIN_WALLET_PATH`) were not read.
- **Frontend / Auth Middleware**: `apps/dashboard/`, `apps/coordinator/src/middleware/`, and `shared/` are **NOT AVAILABLE IN WORKING COPY**, so any external auth/gateway layer present in the original environment cannot be verified here.
- **Container & Host Hardening**: `docker/` and `infrastructure/postgres/` are **NOT AVAILABLE IN WORKING COPY**.
