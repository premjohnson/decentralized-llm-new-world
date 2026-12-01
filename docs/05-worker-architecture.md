# 05 — Worker Architecture

**Status:** **VERIFIED IMPLEMENTATION** (`apps/worker/src/`)

The Worker is a Python application responsible for hardware discovery, registering with the Coordinator, maintaining an independent heartbeat, claiming/executing ML tasks, and optionally serving local GGUF inference over HTTP.

---

## 1. Entrypoints & Configuration

### Configuration (`src/config/settings.py`)
Uses `pydantic-settings` (`BaseSettings`) with `env_prefix="WORKER_"` and `env_file=".env"`:
- `worker_id`: `"worker-01"`
- `coordinator_url`: `"http://localhost:4000"`
- `heartbeat_interval_seconds`: `15`
- `worker_host`: `"0.0.0.0"`, `worker_port`: `8000`
- `model_name`: `"qwen2.5-1.5b-instruct-q4_k_m"`
- `model_path`: `"models/qwen2.5-1.5b-instruct-q4_k_m.gguf"`
- `context_size`: `2048`, `gpu_layers`: `-1`
- `artifact_root`: `"artifacts"`

### Entrypoint A: Worker Daemon (`src/main.py`)
1. Detects hardware (`detect_hardware()`) and hostname (`platform.node()`).
2. Instantiates `CoordinatorClient(settings.coordinator_url)` and `TaskExecutor(...)`.
3. Loops until initial registration succeeds (`register_worker()`), setting `registered = threading.Event()`.
4. Starts a daemon thread (`name="worker-heartbeat"`) running `heartbeat_loop()`, which wakes every `heartbeat_interval_seconds` (15s) to send `POST /api/v1/workers/{workerId}/heartbeat`. If the Coordinator returns `404` (`WorkerNotRegisteredError`), `registered.clear()` triggers automatic re-registration on the next heartbeat cycle.
5. Runs the main task polling loop: while `registered.is_set()`, calls `process_one_task()`, then waits `heartbeat_interval_seconds` (15s) between polls.

### Entrypoint B: Standalone Inference HTTP Server (`src/server.py` + `src/api/app.py`)
- Launches Uvicorn serving `api.app:app` on `settings.worker_host:settings.worker_port` (`0.0.0.0:8000`).
- Exposes `GET /health` and `POST /api/v1/inference` validated by Pydantic models (`InferenceRequestBody`, `InferenceResponseBody` in `src/api/schema.py`).
- Not started by `src/main.py`; runs as an independent process.

---

## 2. Hardware Detection (`src/hardware/detector.py`)

`detect_hardware()` returns an immutable `HardwareInfo` dataclass:
- `cpu_cores`: `psutil.cpu_count(logical=True) or 1`
- `memory_mb`: `int(psutil.virtual_memory().total / (1024 * 1024))`
- `operating_system`: `platform.system()`
- `architecture`: `platform.machine()`
- `gpu` (`GPUInfo`): Runs `nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader,nounits` (5s timeout) and parses `CUDA Version:` from `nvidia-smi` stdout. Falls back safely to `GPUInfo(available=False)` if `nvidia-smi` is missing or errors.

---

## 3. Coordinator HTTP Client (`src/coordinator/client.py`)

`CoordinatorClient` wraps `httpx.Client` (connect/pool timeout `5.0s`, read/write timeout `30.0s`) and provides:

| Method | Coordinator Endpoint | Special Status Handling |
| :--- | :--- | :--- |
| `register_worker()` | `POST /api/v1/workers/register` | `raise_for_status()` |
| `heartbeat_worker()` | `POST /api/v1/workers/{worker_id}/heartbeat` | `404` → `WorkerNotRegisteredError` |
| `claim_task()` | `POST /api/v1/tasks/claim` | `204` → `None`; `404` → `WorkerNotRegisteredError` |
| `mark_task_running()` | `POST /api/v1/tasks/{task_id}/running/{worker_id}` | `409` → `TaskStateConflictError` |
| `complete_task()` | `POST /api/v1/tasks/{task_id}/complete/{worker_id}` | `409` → `TaskStateConflictError` |
| `fail_task()` | `POST /api/v1/tasks/{task_id}/fail/{worker_id}` | `409` → `TaskStateConflictError` |

---

## 4. Task Execution & Sub-Services (`src/tasks/executor.py`)

`TaskExecutor.__init__()` instantiates:
- `LlamaCppEngine(model_path, n_ctx=context_size, n_gpu_layers=gpu_layers)` — **Note:** eagerly checks `Path(model_path).is_file()` and loads the GGUF file into `llama_cpp.Llama` at startup.
- `InferenceService(self.engine)`
- `TrainingService()`
- `AggregationService()`
- `EvaluationService()`

`TaskExecutor.execute(task)` dispatches on `task.get("taskType")`:

| `taskType` | Handler | Output / Artifact |
| :--- | :--- | :--- |
| `"training"` | `TrainingService.train(...)` | Writes `adapter_model.safetensors`, returns `metrics`, `checkpoint`, `device`, `artifact` (`lora_adapter`) |
| `"aggregation"` | `AggregationService.aggregate(...)` | Writes `global_adapter.safetensors`, returns `outputPath`, `sha256`, `sizeBytes`, `workerCount`, `totalSamples`, `artifact` (`model_checkpoint`) |
| `"evaluation"` | `EvaluationService.execute(...)` | Writes `evaluation.json`, returns `artifact` (`evaluation_result`) and `evaluation` metrics |
| `"inference"` | `_execute_inference(task)` | **Defect observed:** calls `InferenceRequest(..., model_name=...)` and `self.inference_service.generate(...)`, which do not match `InferenceRequest.model` and `InferenceService.infer()` |
| Any other value | Raises `UnsupportedTaskError` | Caught in `main.py` and reported via `client.fail_task(...)` |

### Error Handling in `process_one_task()` (`src/main.py`)
- `UnsupportedTaskError` or any general `Exception` during execution triggers `client.fail_task(task_id, worker_id, str(error))`.
- `TaskStateConflictError` (e.g., if the Coordinator timed out and reassigned the task) is logged without attempting `fail_task`.
- `WorkerNotRegisteredError` propagates to `main()`, which clears `registered` so the worker re-registers before claiming new tasks.
