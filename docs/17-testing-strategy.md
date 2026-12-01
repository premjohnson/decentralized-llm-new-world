# 17 — Testing Strategy

**Status:** **VERIFIED IMPLEMENTATION** (Test suites inspected across `apps/coordinator/test/`, `apps/worker/`, and `blockchain-training-registry/tests/`)

> **Note:** Per workspace analysis rules, tests were inspected statically and were **not** executed against live services in this session.

---

## 1. Coordinator Tests (`apps/coordinator/test/`)

Configured in `apps/coordinator/package.json`:
```text
NODE_ENV=test node --import tsx --test --test-concurrency=1 test/**/*.test.ts
```

When `NODE_ENV === "test"`, `apps/coordinator/src/app.ts` disables the background `setInterval` workers (`worker.monitor`, `scheduler.worker`, `task.recovery.worker`) to prevent race conditions with test-controlled PostgreSQL state.

### Test Inventory (17 Files)

| Test File | Scope & Dependencies |
| :--- | :--- |
| `training.job.schema.test.ts` | Pure unit tests for `createJobSchema` (valid/invalid training config). |
| `blockchain.crypto.test.ts` | Pure unit tests for `hashJobId` (determinism, 32-byte output, empty input rejection). |
| `blockchain.service.test.ts` | Unit tests for `BlockchainService` using a mocked `BlockchainClient`. |
| `blockchain.client.test.ts` | Unit tests for `BlockchainClient` PDA derivation (`getTrainingJobPda`, `getTrainingRoundPda`). *(Instantiates `BlockchainClient`, so requires a valid keypair file at `SOLANA_WALLET_PATH` or `$HOME/.config/solana/id.json` at module load time!)* |
| `blockchain.outbox.processor.test.ts` | Integration tests against **PostgreSQL** (`blockchain_outbox` + `jobs`) with a `FakeBlockchainService` covering `REGISTER_JOB`, `UPDATE_STATUS`, `RECORD_ROUND`, idempotency, out-of-order rounds, and retry scheduling. |
| `blockchain.devnet.integration.test.ts` | Live **Solana Devnet** integration test (`registerTrainingJob` + `getTrainingJob`); requires funded Devnet wallet at `SOLANA_WALLET_PATH` or `$HOME/.config/solana/id.json` and network access. |
| `redis.lock.test.ts` | Integration tests against **Redis** (`acquireLock`, `releaseLock`, token ownership, TTL validation). |
| `worker.repository.test.ts` | Integration tests against **PostgreSQL** (`upsertWorker`, `findWorkerById`, `updateWorkerHeartbeat`, `markStaleWorkersOffline`). |
| `worker.routes.test.ts` | Fastify `app.inject()` HTTP + **PostgreSQL** integration tests for `/api/v1/workers/*`. |
| `job.routes.test.ts` | Fastify `app.inject()` + **PostgreSQL** integration tests for `/api/v1/jobs` (including Model Registry readiness flow for inference). |
| `model.routes.test.ts` | Fastify `app.inject()` + **PostgreSQL** integration tests for `/api/v1/models/*` and status transition state machine. |
| `scheduler.service.test.ts` | Integration tests against **PostgreSQL** for `runSchedulerCycle()`. |
| `task.repository.test.ts` | Integration tests against **PostgreSQL** for task claiming, running, completing, failing/retrying, requeuing. *(Note: deletes unrelated pending tasks in the DB during claim tests.)* |
| `task.routes.test.ts` | Fastify `app.inject()` + **PostgreSQL** integration tests for `/api/v1/tasks/*`. *(Note: cancels/deletes unrelated pending tasks in DB during claim tests.)* |
| `task.recovery.service.test.ts` | Pure unit tests for `runTaskRecoveryCycle` timeout validation. |
| `task.recovery.repository.test.ts` | *(Inspect note: this file in `test/` contains a copy of `recoverTimedOutTasks` repository logic rather than `node:test` assertions—see `task.recovery.worker.test.ts` for actual recovery assertions.)* |
| `task.recovery.worker.test.ts` | Integration tests against **PostgreSQL + Redis** for `runTaskRecoveryWorkerCycle()` and `tasks:recovery:global-lock`. |

---

## 2. Worker Tests (`apps/worker/`)

| File | Type & Behavior |
| :--- | :--- |
| `test_fedavg.py` | Unit tests for `FedAvgAggregator` (single adapter, sample-count weighted average, key mismatch rejection, empty list rejection) using `tmp_path` and `safetensors.torch`. |
| `test_training.py` | Standalone smoke script (`main()`) running `LoRATrainer` on `sshleifer/tiny-gpt2` with 4 sample strings in a temporary directory and asserting `adapter_model.safetensors` output. |
| `test_inference.py` | Standalone smoke script (`main()`) loading `settings.model_path` via `LlamaCppEngine` and running `InferenceService.infer()`. |

*(Note: No automated unit tests exist for `src/main.py`, `src/coordinator/client.py`, `src/tasks/executor.py`, `src/evaluation/*`, or `src/api/app.py`—which explains why the interface mismatch in `executor.py._execute_inference` was not caught by tests.)*

---

## 3. Blockchain Smart Contract Tests (`blockchain-training-registry/tests/`)

Configured in `Anchor.toml`:
```text
yarn run ts-mocha -p ./tsconfig.json -t 1000000 "tests/**/*.ts"
```

`tests/blockchain-training-registry.ts` tests the full on-chain lifecycle (with Mocha/Chai):
1. `register_training_job` (verifies `authority`, `modelName`, `modelVersion`, `workerCount`, `roundCount == 0`, `status.registered`).
2. `update_training_status` (`Registered` → `Running`).
3. `record_training_round` (round 1, verifies `roundCount == 1` and `TrainingRound` PDA fields).
4. Rejection of out-of-order round (`round 3` → `InvalidRoundNumber`).
5. Rejection of unauthorized signer (`attacker` keypair → `Unauthorized`).
6. Rejection of invalid transition (`Running` → `Registered` → `InvalidStatusTransition`).
7. Transition `Running` → `Completed`, and rejection of post-completion transition (`Completed` → `Failed` → `InvalidStatusTransition`).
