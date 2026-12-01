# 14 — Data Flow & Sequence Diagrams

All workflows below are traced directly from the inspected source files.

---

## 1. System Startup & Worker Registration

- **Coordinator (`apps/coordinator/src/server.ts`, `app.ts`)**: Connects to PostgreSQL → connects & pings Redis → starts Fastify (`buildApp()`) → starts health monitor (15s), scheduler (5s), task recovery (15s) → starts `BlockchainOutboxWorker` (15s).
- **Worker (`apps/worker/src/main.py`)**: Detects CPU/RAM/GPU (`hardware/detector.py`) → initializes `TaskExecutor` (loads GGUF model via `LlamaCppEngine`) → retries `POST /api/v1/workers/register` until HTTP 201 → spawns daemon `worker-heartbeat` thread → enters task polling loop.

```mermaid
sequenceDiagram
    participant W as Worker (main.py)
    participant HW as HardwareDetector
    participant C as Coordinator (Fastify)
    participant PG as PostgreSQL
    participant Mon as HealthMonitor (15s)

    W->>HW: detect_hardware() (psutil + nvidia-smi)
    HW-->>W: HardwareInfo(cpu, mem, gpu)
    W->>C: POST /api/v1/workers/register
    C->>PG: INSERT INTO workers ... ON CONFLICT DO UPDATE (status='online')
    PG-->>C: WorkerRecord
    C-->>W: 201 Created

    par Heartbeat Thread (every 15s)
        W->>C: POST /api/v1/workers/{workerId}/heartbeat
        C->>PG: UPDATE workers SET status='online', last_heartbeat_at=NOW()
        C-->>W: 200 OK (or 404 -> triggers re-registration)
    and Coordinator Health Monitor (every 15s)
        Mon->>PG: UPDATE workers SET status='offline' WHERE last_heartbeat_at < NOW() - 45s
    end
```

---

## 2. End-to-End Federated Training, FedAvg Aggregation & Blockchain Registration

Traced across `job.routes.ts`, `job.service.ts`, `scheduler.worker.ts`, `task.routes.ts`, `task.repository.ts`, `task.service.ts`, `job.repository.ts`, `blockchain.outbox.worker.ts`, `main.py`, `executor.py`, `training/service.py`, and `aggregation/service.py`.

```mermaid
sequenceDiagram
    actor User
    participant C as Coordinator API
    participant PG as PostgreSQL
    participant Sched as SchedulerWorker (5s)
    participant Outbox as BlockchainOutboxWorker (15s)
    participant Sol as Solana Devnet
    participant W1 as Worker 1
    participant W2 as Worker 2
    participant FS as Shared Filesystem

    User->>C: POST /api/v1/jobs (jobType="training", workers=2, dataset=[...])
    C->>C: normalizeTrainingDataset() + partitionDataset() + hashDataset()
    C->>PG: BEGIN, INSERT jobs (pending), INSERT 2 training tasks, INSERT blockchain_outbox (REGISTER_JOB), COMMIT
    C-->>User: 201 JobRecord (status="pending")

    par Asynchronous Blockchain Registration
        Outbox->>PG: claimPendingBlockchainOutboxEvents() (SKIP LOCKED)
        Outbox->>Sol: register_training_job(jobIdHash, modelName, modelVersion, 2, datasetHash)
        Sol-->>Outbox: tx signature
        Outbox->>PG: markBlockchainOutboxCompleted()
    and Scheduler Transition
        Sched->>PG: countTasksForJob() > 0 -> UPDATE jobs SET status='running'
    end

    W1->>C: POST /api/v1/tasks/claim {workerId: "worker-01"}
    C->>PG: claimNextPendingTask() (SKIP LOCKED, worker-aware check) -> Task 1 (assigned)
    C-->>W1: 200 Task 1
    W1->>C: POST /api/v1/tasks/{task1}/running/worker-01
    W1->>W1: LoRATrainer.train(partition_0)
    W1->>FS: Write adapter_model.safetensors
    W1->>C: POST /api/v1/tasks/{task1}/complete/worker-01 {result: {artifact: ...}}
    C->>PG: BEGIN, markTaskCompleted, createArtifact(lora_adapter), ensureAggregationTask(incomplete), reconcileJobStatus, COMMIT

    W2->>C: POST /api/v1/tasks/claim {workerId: "worker-02"}
    C-->>W2: 200 Task 2
    W2->>C: POST /api/v1/tasks/{task2}/running/worker-02
    W2->>W2: LoRATrainer.train(partition_1)
    W2->>FS: Write adapter_model.safetensors
    W2->>C: POST /api/v1/tasks/{task2}/complete/worker-02 {result: {artifact: ...}}
    C->>PG: BEGIN, markTaskCompleted, createArtifact(lora_adapter), ensureAggregationTask() -> INSERT aggregation task, COMMIT

    W1->>C: POST /api/v1/tasks/claim {workerId: "worker-01"}
    C-->>W1: 200 Aggregation Task
    W1->>C: POST /api/v1/tasks/{aggTask}/running/worker-01
    W1->>FS: Read both adapter_model.safetensors
    W1->>W1: FedAvgAggregator.aggregate() (sampleCount-weighted)
    W1->>FS: Write global_adapter.safetensors
    W1->>C: POST /api/v1/tasks/{aggTask}/complete/worker-01 {result: {artifact: model_checkpoint}}
    C->>PG: BEGIN, markTaskCompleted, createArtifact(model_checkpoint), reconcileJobStatus() -> jobs.status='completed', COMMIT
```

---

## 3. Task State Machine & Recovery Flow

Traced from `task.repository.ts`, `task.service.ts`, and `task.recovery.repository.ts`:

```mermaid
stateDiagram-v2
    [*] --> pending: createTask()
    pending --> assigned: claimNextPendingTask() [attempt += 1]
    assigned --> running: markTaskRunning()
    running --> completed: markTaskCompleted()
    running --> retrying: markTaskFailed() [attempt < max_attempts]
    retrying --> pending: requeueTask() [immediate in failTaskService]
    running --> failed: markTaskFailed() [attempt >= max_attempts]
    assigned --> pending: recoverTimedOutTasks() [attempt < max_attempts]
    running --> pending: recoverTimedOutTasks() [attempt < max_attempts]
    assigned --> failed: recoverTimedOutTasks() [attempt >= max_attempts]
    running --> failed: recoverTimedOutTasks() [attempt >= max_attempts]
    completed --> [*]
    failed --> [*]
```

---

## 4. Model Registry & Inference Gate

1. Operator registers an artifact as a model: `POST /api/v1/models` (`status = 'registered'`).
2. Operator promotes model: `PATCH /api/v1/models/:modelId/status` (`registered` → `ready`).
3. Client submits inference job: `POST /api/v1/jobs` (`jobType = 'inference'`).
4. `createJobService()` checks `getReadyModel(modelName)`. If missing, throws error; if `ready`, persists job + task(s).
5. *(Note: Executing the claimed `inference` task via `apps/worker/src/main.py` currently fails due to the `InferenceRequest`/`InferenceService` interface mismatch in `executor.py`; direct inference via `apps/worker/src/server.py` `POST /api/v1/inference` works independently.)*
