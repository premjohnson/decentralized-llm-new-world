# 08 — Model Training

**Status:** **VERIFIED IMPLEMENTATION** (`apps/coordinator/src/modules/jobs/job.service.ts`, `apps/worker/src/training/*`)

## 1. Coordinator-Side Dataset Partitioning & Task Creation

In `apps/coordinator/src/modules/jobs/job.service.ts`:

1. **Validation (`job.schema.ts`)**: `trainingConfigSchema` requires `config.dataset` (array of `1` to `10,000` non-empty strings up to `100,000` chars each), optional `workers` (`1`–`100`, default `1`), `epochs`, `batchSize`, `learningRate`, `maxLength`, and `lora: { r, alpha, dropout }`.
2. **Normalization (`normalizeTrainingDataset`)**: Calls `.trim()` on every string in `config.dataset`.
3. **Round-Robin Partitioning (`partitionDataset`)**:
   - Requires `workerCount <= dataset.length` (so every worker gets at least 1 sample).
   - Assigns sample `index` to partition `index % workerCount`.
4. **Deterministic Dataset Hash (`hashDataset`)**:
   - Computes `SHA-256` hex digest over `JSON.stringify(normalizedDataset)` for the `REGISTER_JOB` blockchain outbox payload.
5. **Task Payload (`buildTaskPayload`)**:
   - Emits `workerCount` tasks of type `"training"` containing `modelName`, `datasetName`, `config`, `taskIndex`, `totalTasks`, `dataset` (partition slice), `epochs`, `batchSize`, `learningRate`, `maxLength`.

> **Verified Discrepancy:** `buildTaskPayload()` does **not** copy `config.lora` to top-level `payload.lora`. However, `TrainingService.train()` reads `payload.get("lora", {})`. Thus, jobs submitted through `POST /api/v1/jobs` will use the worker's default LoRA parameters (`r=8, alpha=16, dropout=0.05`) unless `lora` is supplied at the top level of a task created directly via `POST /api/v1/tasks`.

---

## 2. Worker-Side Training Execution (`apps/worker/src/training/`)

### `TrainingService` (`service.py`)
- Validates `task_id`, `job_id`, `worker_id` using `_safe_path_component()` (blocks empty strings, `.`, `..`, `/`, `\`).
- Extracts hyperparameters with defaults:
  - `epochs`: `1`
  - `batchSize`: `1`
  - `maxLength`: `128`
  - `learningRate`: `2e-4`
  - `lora`: `{ r: 8, alpha: 16, dropout: 0.05 }`
  - `gradientAccumulationSteps`: `1`
- Computes `sample_count = len(dataset)` (persisted on the artifact for weighted FedAvg).
- Builds output directory:
  `{settings.artifact_root}/jobs/{job_id}/tasks/{task_id}/worker-{worker_id}/adapter`
- Calls `LoRATrainer(config).train(dataset)`.
- Verifies that `adapter_model.safetensors` exists, validates 64-char SHA-256 and integer `sizeBytes`, and attaches:
  ```json
  "artifact": {
    "jobId": "...",
    "taskId": "...",
    "workerId": "...",
    "artifactType": "lora_adapter",
    "storageUri": "<absolute path to adapter_model.safetensors>",
    "sha256": "<64-char hex>",
    "sizeBytes": 760,
    "sampleCount": 2,
    "modelName": "...",
    "format": "safetensors"
  }
  ```

### `LoRATrainer` (`trainer.py`), `dataset.py`, `checkpoint.py`, `metrics.py`
1. **Device selection**: `"cuda"` if `torch.cuda.is_available()` else `"cpu"`.
2. **Tokenizer & Dataset (`dataset.py`)**:
   - Loads `AutoTokenizer.from_pretrained(self.config.model_name)`; sets `pad_token = eos_token` if missing.
   - `build_text_dataset()` strips texts, rejects empty samples, and creates a Hugging Face `Dataset`.
   - `tokenize_dataset()` maps `tokenizer(batch["text"], truncation=True, max_length=max_length, padding=False)`.
3. **Model & PEFT LoRA Wrapping (`trainer.py`)**:
   - Loads `AutoModelForCausalLM.from_pretrained(model_name, torch_dtype=torch.float16 if cuda else torch.float32)`.
   - Wraps with `get_peft_model(model, LoraConfig(task_type=TaskType.CAUSAL_LM, r=lora_r, lora_alpha=lora_alpha, lora_dropout=lora_dropout, bias="none"))`.
4. **Hugging Face `Trainer`**:
   - Uses `DataCollatorForLanguageModeling(tokenizer=tokenizer, mlm=False)` (causal LM).
   - `TrainingArguments`: `fp16=(device == "cuda")`, `bf16=False`, `logging_steps=1`, `save_strategy="epoch"`, `report_to=[]`, `remove_unused_columns=False`.
5. **Artifact Saving (`checkpoint.py`)**:
   - Saves PEFT adapter (`model.save_pretrained(output_directory, safe_serialization=True)`) and tokenizer (`tokenizer.save_pretrained(output_directory)`).
   - `create_checkpoint_artifact()` hashes `adapter_model.safetensors` in 1 MiB chunks via `calculate_sha256()` and records `size_bytes`.
   - Returns `TrainingResult(metrics=TrainingMetrics(...), checkpoint=CheckpointArtifact(...), device=device)`.

### Smoke Test (`apps/worker/test_training.py`)
Trains `sshleifer/tiny-gpt2` (`r=4, lora_alpha=8, max_length=64`) on 4 sample strings in a temporary directory and asserts `adapter_model.safetensors`, 64-char `sha256`, and `samples == 4`.
