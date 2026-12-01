# 21 — Repository Analysis Limitations

This document records all constraints, excluded files, and empty directories encountered during the static analysis of this sanitized Windows working copy (`c:\Users\LINA\Documents\decentralized-llm`).

## 1. Category Accounting

Following project analysis rules, unavailable files are classified strictly without assuming whether absent files are unimplemented or simply omitted from the Windows copy:

### A. Security-Restricted / Intentionally Excluded from Inspection
- **`apps/coordinator/.env`** (506 B): Present in the working copy; **INTENTIONALLY EXCLUDED / SECURITY-RESTRICTED** and deliberately not read or reproduced.
- **Solana Authority Keypair** (`~/.config/solana/id.json` / `BLOCKCHAIN_WALLET_PATH`): Outside workspace and security-restricted; not accessed.

### B. Empty Files (`0 B`) in Working Copy
- **`.env.example`** (`0 B`) — **NOT AVAILABLE IN WORKING COPY**
- **`README.md`** (`0 B` prior to documentation generation)
- **`apps/worker/README.md`** (`0 B`) — **NOT AVAILABLE IN WORKING COPY**

### C. Empty Directories in Working Copy (**NOT AVAILABLE IN WORKING COPY**)
- `apps/dashboard/` — Frontend application (referenced conceptually by system architecture, no source files present).
- `apps/coordinator/src/modules/aggregation/` — Empty directory (aggregation scheduling is implemented in `task.service.ts` + `artifact.repository.ts`).
- `apps/coordinator/src/modules/health/` — Empty directory (`GET /health` is implemented inline in `app.ts`).
- `apps/coordinator/src/infrastructure/` — Empty directory.
- `apps/coordinator/src/middleware/` — Empty directory.
- `blockchain-training-registry/app/` — Empty directory.
- `checkpoints/`, `datasets/`, `docker/`, `infrastructure/postgres/` — Empty directories.
- `ml/aggregation/`, `ml/evaluation/`, `ml/models/`, `ml/training/` — Empty directories (active ML implementations live under `apps/worker/src/`).
- `shared/crypto/`, `shared/schemas/` — Empty directories (validation schemas and hashing live inside `apps/coordinator/` and `apps/worker/`).

### D. Binary / Generated Files Not Inspected as Source
- `apps/worker/models/qwen2.5-1.5b-instruct-q4_k_m.gguf` (~1.12 GB binary model) and `.cache/huggingface/` metadata.
- `apps/worker/checkpoints/` and `apps/worker/artifacts/jobs/` binary weights/optimizer states (sampled `adapter_config.json` and `evaluation.json` metadata only).
- Lockfiles (`package-lock.json`, `yarn.lock`, `Cargo.lock`) and build/dependency caches (`node_modules/`, `target/`).

## 2. What Could Not Be Verified Dynamically

- **Runtime Execution**: No commands were executed to start Docker, migrate PostgreSQL, run `npm test`, run `pytest`, or send Solana Devnet transactions, as the task scope is strictly read-only inspection and documentation authoring.
- **Original WSL Environment State**: Any untracked files, local `.env` values, Solana keypairs, or uncopied directories (`apps/dashboard/`, `docker/`, etc.) remaining in the original WSL filesystem were intentionally not accessed.
