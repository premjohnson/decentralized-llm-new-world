# 06 — Dashboard & Shared Modules Status

This document records the exact status of the directories outside `apps/coordinator/`, `apps/worker/`, and `blockchain-training-registry/` that are present in the working copy as empty folders.

## 1. Web Dashboard (`apps/dashboard/`)

**Status:** **NOT AVAILABLE IN WORKING COPY**

- `apps/dashboard/` exists as an empty directory in this workspace.
- No `package.json`, React/Next.js components, routing, state management, WebSocket/SSE clients, or frontend authentication code are present in this working copy.
- **What can be verified from the Coordinator (`apps/coordinator/src/app.ts`):**
  - `@fastify/cors` is currently configured with `origin: false`, meaning cross-origin browser requests from a separate frontend origin would currently be rejected unless a reverse proxy serves both or CORS is enabled.
  - No WebSocket or Server-Sent Events (SSE) endpoints exist in `apps/coordinator/src/`—the Coordinator currently exposes synchronous JSON REST endpoints only (`workers`, `jobs`, `tasks`, `artifacts`, `models`, `health`).
- **What cannot be verified:** Whether a dashboard implementation exists in the original WSL environment or has not yet been created.

---

## 2. Shared Modules (`shared/schemas/`, `shared/crypto/`)

**Status:** **NOT AVAILABLE IN WORKING COPY**

- Both `shared/schemas/` and `shared/crypto/` exist as empty directories in this workspace.
- Neither `apps/coordinator` nor `apps/worker` imports from `../../shared/...`.
- **Where equivalent functionality currently lives:**
  - **Schemas & Validation**: Implemented independently inside `apps/coordinator/src/modules/*/*.schema.ts` (using Zod 4) and `apps/worker/src/api/schema.py` (using Pydantic v2).
  - **Cryptography / Hashing**: Implemented locally in `apps/coordinator/src/modules/blockchain/blockchain.crypto.ts` (`hashJobId` using `node:crypto`), `apps/coordinator/src/modules/jobs/job.service.ts` (`hashDataset`), `apps/worker/src/training/checkpoint.py` (`calculate_sha256`), and `apps/worker/src/evaluation/service.py` (`hashlib.sha256`).

---

## 3. Top-Level ML, Datasets, and Checkpoints (`ml/`, `datasets/`, `checkpoints/`)

**Status:** **NOT AVAILABLE IN WORKING COPY** (Top-level placeholders) / **VERIFIED IMPLEMENTATION** (Inside `apps/worker/`)

- Top-level `ml/models/`, `ml/training/`, `ml/aggregation/`, `ml/evaluation/`, `datasets/`, and `checkpoints/` exist as empty directories in this working copy.
- In the verified codebase, the active ML implementations and generated outputs live inside `apps/worker/`:
  - Training: `apps/worker/src/training/`
  - Aggregation: `apps/worker/src/aggregation/`
  - Evaluation: `apps/worker/src/evaluation/`
  - Inference: `apps/worker/src/inference/`
  - Models: `apps/worker/models/qwen2.5-1.5b-instruct-q4_k_m.gguf`
  - Generated Checkpoints & Artifacts: `apps/worker/checkpoints/` and `apps/worker/artifacts/jobs/`
- Notice that `apps/coordinator/src/modules/jobs/job.schema.ts` accepts training and evaluation datasets inline as JSON string arrays (`config.dataset`), rather than loading files from the top-level `datasets/` directory.
