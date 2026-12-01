# 09 — Model Aggregation

**Status:** **VERIFIED IMPLEMENTATION** (`apps/coordinator/src/modules/jobs/task.service.ts`, `apps/coordinator/src/modules/artifacts/artifact.repository.ts`, `apps/worker/src/aggregation/*`)

## 1. Coordinator Aggregation Orchestration

When any task completes via `POST /api/v1/tasks/:taskId/complete/:workerId`, `completeTaskService()` (`apps/coordinator/src/modules/jobs/task.service.ts`) runs the following inside **one PostgreSQL transaction**:

1. Marks the task `completed` (`markTaskCompleted`) and registers its artifact (`registerTaskArtifact`).
2. If `completedTask.taskType === "training"`, calls `ensureAggregationTask(jobId, client)`:
   - Acquires a row-level lock on `jobs` (`SELECT ... FROM jobs WHERE job_id = $1 FOR UPDATE`) so two workers finishing simultaneously cannot race to create duplicate aggregation tasks.
   - Checks if a task with `task_type = 'aggregation'` already exists for `job_id` (additionally enforced at the DB level by migration `006_one_aggregation_task_per_job.sql`: `CREATE UNIQUE INDEX idx_tasks_one_aggregation_per_job ON tasks (job_id) WHERE task_type = 'aggregation'`).
   - Counts `total_training_tasks` and `completed_training_tasks`. Returns `null` if any training task is still incomplete.
   - Queries `findTrainingArtifactsForAggregation(jobId, client)` (`artifact.repository.ts`), joining `artifacts` with `tasks` where `artifact_type = 'lora_adapter'`, `task_type = 'training'`, and `t.status = 'completed'`.
   - Throws an error (rolling back the transaction) if `artifacts.length !== totalTrainingTasks`.
   - Creates **one** pending `aggregation` task (`maxAttempts: 3`) with payload:
     ```json
     {
       "modelName": "<job.model_name>",
       "artifacts": [
         {
           "path": "<artifact.storageUri>",
           "sampleCount": 2,
           "sha256": "<64-char hex>",
           "workerId": "worker-01",
           "taskId": "<uuid>"
         }
       ]
     }
     ```
3. Calls `reconcileJobStatus(jobId, client)` (`job.repository.ts`), which keeps the `training` job in `running` until **both** all training tasks and the aggregation task are `completed`.

---

## 2. Worker-Side FedAvg Execution (`apps/worker/src/aggregation/`)

### `AggregationService` (`service.py`)
- Validates `task_id`, `job_id`, `worker_id` via `_safe_path_component()`.
- Validates `modelName` (non-empty string) and `artifacts` (non-empty array where each entry has a non-empty `path` pointing to an existing file `artifact_path.is_file()` and a positive integer `sampleCount`).
- Writes the aggregated adapter to:
  `{settings.artifact_root}/jobs/{job_id}/tasks/{task_id}/worker-{worker_id}/global/global_adapter.safetensors`
- Registers the output as `artifactType: "model_checkpoint"`, `format: "safetensors"`, plus `workerCount` and `totalSamples`.

### `FedAvgAggregator` (`fedavg.py`)
Implements sample-count-weighted Federated Averaging across `.safetensors` files:

1. **Load**: Loads each `AdapterArtifact.path` using `safetensors.torch.load_file()`.
2. **Compatibility Validation (`_validate_compatible_state_dicts`)**:
   - Ensures all adapters have the exact same set of tensor keys (`keys == reference_keys`).
   - Ensures every tensor key has the exact same `torch.Tensor.shape` across all workers.
3. **Weighted Average (`_weighted_average`)**:
   - Computes `total_samples = sum(artifact.sample_count for artifact in artifacts)`.
   - For each tensor key `k`, initializes a `torch.float32` zero accumulator and computes:
     $$\text{global}[k] = \sum_{i=1}^{N} \text{float32}(\text{adapter}_i[k]) \times \frac{\text{sample\_count}_i}{\text{total\_samples}}$$
   - Casts the result back to `reference[k].dtype`.
4. **Save & Hash**: Writes `global_adapter.safetensors` with `safetensors.torch.save_file()` and computes `calculate_sha256()` and `size_bytes`.

---

## 3. Architectural Observations

- **Shared Filesystem Requirement**: `TrainingService` saves `storageUri` as an absolute local path (`str(checkpoint_file.resolve())`), and `AggregationService` opens `Path(path)` directly. In a multi-node deployment without a shared network filesystem (NFS/EFS/mounted volume) or object store (S3/MinIO), an aggregation worker on Host B cannot read an adapter written on Host A.
- **Checksum Non-Verification on Read**: Although the Coordinator includes `sha256` for each adapter in the aggregation task payload, `AggregationService` does not re-verify the `.safetensors` file's SHA-256 against the payload before aggregating.
