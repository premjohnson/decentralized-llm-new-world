# 10 — Model Evaluation & Inference

## 1. Model Evaluation (`apps/worker/src/evaluation/`)

**Status:** **VERIFIED IMPLEMENTATION**

### `EvaluationService` (`service.py`)
- Validates `modelName` (non-empty string), `dataset` (non-empty list of strings), and `maxLength` (positive integer, default `512`).
- Instantiates `ModelEvaluator(model_name=model_name, max_length=max_length)` and calls `evaluator.evaluate(dataset)`.
- Writes `evaluation.json` (sorted, indented JSON) to:
  `{self.artifact_root}/jobs/{job_id}/tasks/{task_id}/worker-{worker_id}/evaluation/evaluation.json`
- Computes `sha256` and `sizeBytes`, returning both `artifact` (`artifactType: "evaluation_result"`, `format: "json"`) and `evaluation` metadata.
- **Note:** Unlike `TrainingService` and `AggregationService`, `EvaluationService.__init__(self, artifact_root: str = "artifacts")` does not read `settings.artifact_root` and does not apply `_safe_path_component()` to `job_id`/`task_id`/`worker_id`. Also, Coordinator's `evaluationConfigSchema` accepts an optional `metrics` array which is forwarded in the task payload, but `EvaluationService` ignores `metrics` and always computes `loss` and `perplexity`.

### `ModelEvaluator` (`evaluator.py`)
- Loads `AutoTokenizer.from_pretrained(model_name)` (sets `pad_token = eos_token` if missing) and `AutoModelForCausalLM.from_pretrained(model_name)` in `.eval()` mode on `cuda` (if available) or `cpu`.
- Under `@torch.no_grad()`, iterates over each non-empty string sample:
  - Tokenizes with `truncation=True, max_length=self.max_length`.
  - Skips sequences with fewer than 2 tokens (`input_ids.shape[1] < 2`).
  - Runs `self.model(input_ids=input_ids, attention_mask=attention_mask, labels=input_ids)`.
  - Validates finite `outputs.loss` and accumulates `total_loss`.
- Computes:
  - `average_loss = total_loss / evaluated_samples`
  - `perplexity = math.exp(min(average_loss, 20.0))` (capped exponent at `20.0` to prevent overflow).

---

## 2. Inference (`apps/worker/src/inference/` & `apps/worker/src/api/`)

**Status:** **PARTIALLY VERIFIED** (Standalone HTTP API is **VERIFIED IMPLEMENTATION**; Daemon Task-Based Inference has an interface bug in `executor.py`)

### Engine & Service (`inference/engine.py`, `inference/service.py`, `inference/types.py`)
- **`InferenceEngine`** (ABC): Defines `infer(self, request: InferenceRequest) -> InferenceResponse`.
- **`LlamaCppEngine`**: Validates `Path(model_path).is_file()` (raises `FileNotFoundError` if missing) and initializes `llama_cpp.Llama(model_path=..., n_ctx=n_ctx, n_gpu_layers=n_gpu_layers, n_threads=n_threads, verbose=False)`. Calls `self._llm(request.prompt, max_tokens=request.max_tokens, temperature=request.temperature)` and returns `InferenceResponse(request_id, model, text=text.strip())`.
- **`InferenceService`**: Wraps `InferenceEngine.infer(request)`, measures `latency_ms` via `perf_counter()`, and logs completion to stdout.
- **`InferenceRequest` / `InferenceResponse`** (`inference/types.py`):
  - `InferenceRequest`: fields `request_id: str`, `model: str`, `prompt: str`, `max_tokens: int = 256`, `temperature: float = 0.7`.
  - `InferenceResponse`: fields `request_id: str`, `model: str`, `text: str`.

### Standalone Worker HTTP Server (`src/server.py`, `src/api/app.py`, `src/api/schema.py`)
- **VERIFIED IMPLEMENTATION**: `create_app()` initializes `LlamaCppEngine` and `InferenceService` using `settings`.
- `GET /health` → `{"status": "ok", "workerId": settings.worker_id}`
- `POST /api/v1/inference` → checks `body.model == settings.model_name` (HTTP 400 otherwise), builds `InferenceRequest(request_id=..., model=..., ...)`, calls `inference_service.infer(request)`, and returns `InferenceResponseBody`.

### Task-Based Inference Defect (`src/tasks/executor.py` lines 122–140)
When the worker daemon (`src/main.py`) claims an `inference` task from the Coordinator, `TaskExecutor._execute_inference()` executes:
```python
request = InferenceRequest(
    request_id=str(task.get("taskId", "")),
    model_name=model_name,       # <-- BUG: field is `model` in InferenceRequest
    prompt=prompt,
    max_tokens=max_tokens,
    temperature=float(temperature),
)
result = self.inference_service.generate(request)  # <-- BUG: method is `infer()` in InferenceService
return {
    "requestId": request.request_id,
    "modelName": result.model_name,  # <-- BUG: field is `model` in InferenceResponse
    "text": result.text,
}
```
Because of these three mismatches (`model_name` vs `model`, `generate` vs `infer`, `result.model_name` vs `result.model`), claiming an `inference` task via `src/main.py` will raise `TypeError` / `AttributeError`, which `process_one_task()` catches and reports as a task failure to the Coordinator.
