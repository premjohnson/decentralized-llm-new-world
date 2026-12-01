# 12 — Database Design

**Status:** **VERIFIED IMPLEMENTATION** (`apps/coordinator/src/db/`)

PostgreSQL 17 serves as the Coordinator's authoritative state store. Schema evolution is managed by `apps/coordinator/src/db/migrate.ts`, which executes `.sql` files in `apps/coordinator/src/db/migrations/` sorted lexicographically inside individual transactions and records versions in `schema_migrations`.

## Entity-Relationship Diagram

```mermaid
erDiagram
    workers ||--o{ tasks : "assigned_to (ON DELETE SET NULL)"
    workers ||--o{ artifacts : "produced_by (ON DELETE SET NULL)"
    jobs ||--o{ tasks : "contains (ON DELETE CASCADE)"
    jobs ||--o{ artifacts : "owns (ON DELETE CASCADE)"
    jobs ||--o{ blockchain_outbox : "emits (ON DELETE CASCADE)"
    tasks ||--o{ artifacts : "generates (ON DELETE CASCADE)"
    artifacts ||--o| model_registry : "backs (ON DELETE RESTRICT)"

    workers {
        varchar worker_id PK
        varchar hostname
        integer cpu_cores
        integer memory_mb
        boolean gpu
        varchar gpu_model
        integer vram_mb
        varchar status "online | offline"
        timestamptz registered_at
        timestamptz last_heartbeat_at
        timestamptz updated_at
    }

    jobs {
        uuid job_id PK
        varchar name
        varchar job_type "training | inference | evaluation"
        varchar status "pending | running | completed | failed | cancelled"
        varchar model_name
        varchar dataset_name
        jsonb config
        timestamptz created_at
        timestamptz updated_at
        timestamptz started_at
        timestamptz completed_at
    }

    tasks {
        uuid task_id PK
        uuid job_id FK
        varchar worker_id FK
        varchar task_type "training | inference | evaluation | aggregation"
        varchar status "pending | assigned | running | completed | failed | retrying | cancelled"
        jsonb payload
        jsonb result
        integer attempt
        integer max_attempts
        text error_message
        timestamptz created_at
        timestamptz updated_at
        timestamptz assigned_at
        timestamptz started_at
        timestamptz completed_at
        timestamptz failed_at
    }

    artifacts {
        uuid artifact_id PK
        uuid task_id FK
        uuid job_id FK
        varchar worker_id FK
        varchar artifact_type "lora_adapter | model_checkpoint | evaluation_result"
        text storage_uri
        char sha256
        bigint size_bytes
        integer sample_count
        varchar model_name
        varchar format
        timestamptz created_at
    }

    model_registry {
        uuid model_id PK
        varchar model_name
        varchar version
        uuid artifact_id FK
        varchar status "registered | ready | deprecated | failed"
        varchar base_model_name
        jsonb metadata
        timestamptz created_at
        timestamptz updated_at
    }

    blockchain_outbox {
        uuid outbox_id PK
        uuid job_id FK
        text event_type "REGISTER_JOB | UPDATE_STATUS | RECORD_ROUND"
        jsonb payload
        text status "pending | processing | completed | failed"
        text idempotency_key UK
        integer attempts
        timestamptz available_at
        timestamptz locked_at
        timestamptz completed_at
        text last_error
        timestamptz created_at
        timestamptz updated_at
    }
```

## Migration History (`src/db/migrations/`)

| Migration | Summary |
| :--- | :--- |
| `001_create_workers.sql` | Creates `workers` table (`status IN ('online', 'offline')`, `cpu_cores > 0`, `memory_mb > 0`, `vram_mb IS NULL OR vram_mb > 0`) and indexes on `status` and `last_heartbeat_at`. |
| `002_create_jobs_and_tasks.sql` | Creates `jobs` and `tasks` tables, foreign keys (`ON DELETE CASCADE` on `job_id`, `ON DELETE SET NULL` on `worker_id`), status/type checks, and partial index `idx_tasks_pending ON tasks(created_at) WHERE status = 'pending'`. |
| `003_add_task_result.sql` | Adds `result JSONB` column to `tasks`. |
| `004_artifacts.sql` | Creates `artifacts` table with `UNIQUE (task_id, artifact_type)`, `sha256 CHAR(64)`, `size_bytes >= 0`, and indexes on `task_id`, `job_id`, `worker_id`, `created_at`, `sha256`. |
| `005_artifact_sample_count.sql` | Adds `sample_count INTEGER DEFAULT 1` with `CHECK (sample_count IS NULL OR sample_count > 0)`, backfilling existing `lora_adapter` rows to `1`. |
| `006_one_aggregation_task_per_job.sql` | Adds partial unique index `idx_tasks_one_aggregation_per_job ON tasks (job_id) WHERE task_type = 'aggregation'` to enforce at most one aggregation task per job at the database layer. |
| `007_model_registry.sql` | Creates `model_registry` table with `UNIQUE (model_name, version)`, `UNIQUE (artifact_id)`, `ON DELETE RESTRICT` FK to `artifacts`, and indexes on `model_name`, `status`, `(model_name, status)`, `created_at`. |
| `008_blockchain_outbox.sql` | Creates `blockchain_outbox` table (`idempotency_key TEXT UNIQUE`), partial indexes for pending (`available_at, created_at`) and processing (`locked_at`) rows, and indexes on `job_id` and `status`. |

## Concurrency & Transactional Patterns

- **Pool Configuration (`src/db/pool.ts`)**: `pg.Pool` with `max: env.DATABASE_POOL_MAX` (default `10`), `idleTimeoutMillis: 30_000`, `connectionTimeoutMillis: 5_000`, `allowExitOnIdle: true`, `application_name: "decentralized-llm-coordinator"`.
- **`withTransaction()` (`src/db/transaction.ts`)**: Acquires a client, runs `BEGIN`, executes callback, `COMMIT`s on success or `ROLLBACK`s on error, and always releases the client.
- **Lock-Free Queue Claiming**:
  - `claimNextPendingTask()` (`task.repository.ts`) and `claimPendingBlockchainOutboxEvents()` (`blockchain.outbox.repository.ts`) use `FOR UPDATE SKIP LOCKED` to avoid worker/processor contention.
- **Job-Level Serialization**:
  - `ensureAggregationTask()` (`task.service.ts`) and `reconcileJobStatus()` (`job.repository.ts`) lock the parent `jobs` row via `SELECT ... FROM jobs WHERE job_id = $1 FOR UPDATE` inside `completeTaskService()`'s single transaction.
