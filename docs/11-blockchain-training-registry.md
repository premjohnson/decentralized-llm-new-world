# 11 — Blockchain Training Registry

**Status:** **VERIFIED IMPLEMENTATION** (Smart contract & tests in `blockchain-training-registry/`, Coordinator outbox & client in `apps/coordinator/src/modules/blockchain/`) | **PARTIALLY VERIFIED** (Only `REGISTER_JOB` is enqueued by current Coordinator workflows)

---

## 1. Solana Anchor Program (`blockchain-training-registry/programs/blockchain-training-registry/src/lib.rs`)

- **Program ID:** `AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT`
- **Anchor / Rust:** `anchor-lang = "0.32.1"`, Rust `1.89.0`, configured for Solana `devnet` in `Anchor.toml`.

### On-Chain Accounts & PDAs

#### `TrainingJob`
- **Seeds:** `["training_job", job_id_hash]` (32-byte `SHA-256(jobId)`)
- **Allocated Space (`TrainingJob::SPACE`):** `231` bytes (`8` discriminator + `32` authority + `32` job_id_hash + `4+64` model_name + `4+32` model_version + `2` worker_count + `32` dataset_hash + `1` status + `8` created_at + `8` updated_at + `4` round_count + `1` bump)
- **Fields:**
  - `authority: Pubkey`
  - `job_id_hash: [u8; 32]`
  - `model_name: String` (1–64 bytes)
  - `model_version: String` (1–32 bytes)
  - `worker_count: u16` (> 0)
  - `dataset_hash: [u8; 32]`
  - `status: TrainingStatus` (`Registered | Running | Completed | Failed`)
  - `created_at: i64`, `updated_at: i64`
  - `round_count: u32`
  - `bump: u8`

#### `TrainingRound`
- **Seeds:** `["training_round", training_job.key().as_ref(), &round_number.to_le_bytes()]`
- **Allocated Space (`TrainingRound::SPACE`):** `153` bytes (`8` + `32` + `8` + `32` + `32` + `32` + `8` + `1`)
- **Fields:** `training_job: Pubkey`, `round_number: u64`, `checkpoint_hash: [u8; 32]`, `artifact_hash: [u8; 32]`, `aggregation_hash: [u8; 32]`, `created_at: i64`, `bump: u8`.

### Instructions & State Machine

1. **`register_training_job(job_id_hash, model_name, model_version, worker_count, dataset_hash)`**
   - Initializes `TrainingJob` PDA paid by `authority`, sets `status = TrainingStatus::Registered`, `round_count = 0`, and emits `TrainingJobRegistered`.
2. **`record_training_round(round_number, checkpoint_hash, artifact_hash, aggregation_hash)`**
   - Requires `job.authority == authority.key()` (`Unauthorized`).
   - Requires `round_number == job.round_count as u64 + 1` (`InvalidRoundNumber`).
   - Requires `job.status != Completed && job.status != Failed` (`JobTerminal`).
   - Initializes `TrainingRound` PDA, increments `job.round_count` (`checked_add(1)`), emits `TrainingRoundRecorded`.
3. **`update_training_status(new_status)`**
   - Requires `job.authority == authority.key()` (`Unauthorized`).
   - Enforces `is_valid_status_transition`:

```mermaid
stateDiagram-v2
    [*] --> Registered: register_training_job
    Registered --> Running: update_training_status
    Registered --> Failed: update_training_status
    Running --> Completed: update_training_status
    Running --> Failed: update_training_status
    Completed --> [*]
    Failed --> [*]
```

### Custom Errors (`RegistryError`, codes `6000`–`6009`)
`EmptyModelName`, `ModelNameTooLong`, `EmptyModelVersion`, `ModelVersionTooLong`, `InvalidWorkerCount`, `Unauthorized`, `InvalidRoundNumber`, `JobTerminal`, `InvalidStatusTransition`, `CounterOverflow`.

---

## 2. Coordinator Blockchain Adapter & Transactional Outbox (`apps/coordinator/src/modules/blockchain/`)

### `BlockchainClient` (`blockchain.client.ts`) & `BlockchainService` (`blockchain.service.ts`)
- Loads the 64-byte Solana secret key JSON array from `env.BLOCKCHAIN_WALLET_PATH` (never stored in `.env`).
- Uses `Connection(rpcUrl, "confirmed")`, `AnchorProvider`, and the local IDL at `src/modules/blockchain/idl/blockchain_training_registry.json`.
- `hashJobId(jobId)` (`blockchain.crypto.ts`) computes `SHA-256(jobId, "utf8")` → 32-byte `Uint8Array`.
- Exposes `registerTrainingJob`, `updateTrainingStatus`, `recordTrainingRound`, `getTrainingJob`, `trainingJobExists`, and `getAuthorityBalance`.

### Transactional Outbox (`blockchain.outbox.repository.ts`, `processor.ts`, `worker.ts`)
- **Worker (`BlockchainOutboxWorker`)**: Started by `src/server.ts`, polls every `15,000 ms` (runs immediately on start). Supports graceful `stop()` waiting for any active cycle to finish.
- **Processor (`BlockchainOutboxProcessor`)**:
  1. Calls `releaseStaleBlockchainOutboxEvents(300)` to unlock `processing` rows whose `locked_at` is older than 5 minutes.
  2. Claims up to `10` rows (`status = 'pending' AND available_at <= NOW()`) using `FOR UPDATE SKIP LOCKED`, incrementing `attempts` and setting `status = 'processing'`.
  3. Dispatches each event idempotently by querying on-chain PDA state first:
     - `REGISTER_JOB`: If `getTrainingJob(jobId)` already exists on-chain, skips RPC write and marks outbox completed.
     - `UPDATE_STATUS`: Verifies job exists on-chain; if `currentStatus === requestedStatus`, marks completed idempotently; else submits `updateTrainingStatus`.
     - `RECORD_ROUND`: Verifies job exists; if `currentRound >= roundNumber`, marks completed idempotently; if `roundNumber !== currentRound + 1`, throws to trigger delayed retry; else submits `recordTrainingRound`.
  4. On success: `markBlockchainOutboxCompleted()`.
  5. On failure: `markBlockchainOutboxFailed(outboxId, message, 30)` — returns the row to `pending` with `available_at = NOW() + 30s` (no max retry cap).

### Current Integration Coverage
- **Enqueued today:** `createJobService()` (`job.service.ts`) atomically inserts a `REGISTER_JOB` event (`idempotencyKey = REGISTER_JOB:${jobId}`) whenever a `training` job is created.
- **Not yet enqueued:** Neither `scheduler.service.ts` (when moving job to `running`), `task.service.ts` (when aggregation completes), nor `job.repository.ts` (`reconcileJobStatus` on `completed`/`failed`) inserts `UPDATE_STATUS` or `RECORD_ROUND` events into `blockchain_outbox`. Those handlers are implemented and tested in `blockchain.outbox.processor.test.ts`, awaiting future Coordinator lifecycle hooks.
