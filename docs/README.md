# Decentralized LLM — Technical Documentation

Welcome to the engineering documentation for the **Decentralized LLM** project. This documentation was reconstructed directly from the available source code, database migrations, configuration schemas, smart contract code, and test suites in the working repository.

## Traceability & Verification Legend

Because this Windows workspace is a sanitized working copy of the original WSL development environment, certain files or directories may be absent, empty, or excluded for security reasons. Throughout this documentation, technical claims are annotated with the following verification labels:

| Label | Meaning |
| :--- | :--- |
| **VERIFIED IMPLEMENTATION** | Behavior, types, routes, schemas, or logic directly observed in source files inspected in this workspace. |
| **PARTIALLY VERIFIED** | Subsystem exists and core logic is implemented, but some integration points, callers, or companion artifacts are absent or disconnected. |
| **NOT AVAILABLE IN WORKING COPY** | Directory or file is empty or absent in this working copy (e.g., `apps/dashboard/`, `ml/`, `shared/`, `docker/`). |
| **INTENTIONALLY EXCLUDED / SECURITY-RESTRICTED** | Sensitive file present or excluded for security (e.g., `apps/coordinator/.env`, Solana keypairs) and deliberately not read or reproduced. |
| **UNVERIFIED** | Claim or runtime behavior that cannot be confirmed from static inspection alone without executing external services or inspecting excluded files. |

## Documentation Index

| Document | Description |
| :--- | :--- |
| [01 — Project Overview](01-project-overview.md) | Problem statement, objectives, verified capabilities, and subsystem summary |
| [02 — System Architecture](02-system-architecture.md) | End-to-end architecture, component boundaries, and communication protocols |
| [03 — Repository Structure](03-repository-structure.md) | Complete directory inventory, empty directories, and sanitized-copy accounting |
| [04 — Coordinator Architecture](04-coordinator-architecture.md) | Fastify server, worker monitoring, job/task lifecycle, scheduler, recovery, and registries |
| [05 — Worker Architecture](05-worker-architecture.md) | Python worker daemon, standalone FastAPI server, hardware detection, and task execution |
| [06 — Dashboard & Shared Modules Status](06-dashboard-and-shared-modules.md) | Status of `apps/dashboard/`, `shared/`, `ml/`, `datasets/`, and `checkpoints/` |
| [07 — Machine Learning Pipeline](07-machine-learning-pipeline.md) | Training, FedAvg aggregation, evaluation, inference, and Model Registry gating |
| [08 — Model Training](08-model-training.md) | Dataset partitioning, `TrainingService`, `LoRATrainer`, PEFT/Transformers configuration |
| [09 — Model Aggregation](09-model-aggregation.md) | Coordinator aggregation triggering, `AggregationService`, and `FedAvgAggregator` math |
| [10 — Model Evaluation & Inference](10-model-evaluation-and-inference.md) | `EvaluationService`, `ModelEvaluator`, `LlamaCppEngine`, and executor discrepancies |
| [11 — Blockchain Training Registry](11-blockchain-training-registry.md) | Solana Anchor smart contract (`lib.rs`), PDAs, IDL, and Coordinator outbox pattern |
| [12 — Database Design](12-database-design.md) | PostgreSQL migrations (`001`–`008`), schema, constraints, indexes, and concurrency |
| [13 — API Reference](13-api-reference.md) | Complete HTTP API specifications for Coordinator and Worker |
| [14 — Data Flow & Sequence Diagrams](14-data-flow-and-sequence-diagrams.md) | Traced end-to-end execution workflows and Mermaid sequence/state diagrams |
| [15 — Security Architecture](15-security-architecture.md) | Implemented controls, partial controls, security concerns, and unverified areas |
| [16 — Docker & Deployment](16-docker-and-deployment.md) | Docker Compose infrastructure, PostgreSQL/Redis setup, and Solana Devnet deployment |
| [17 — Testing Strategy](17-testing-strategy.md) | Node.js, Python, and Anchor test suites, coverage, and test behaviors |
| [18 — Environment Configuration](18-environment-configuration.md) | Safe configuration schemas (`env.ts`, `settings.py`, `Anchor.toml`) |
| [19 — Troubleshooting](19-troubleshooting.md) | Diagnosing startup, database, worker, inference, and blockchain issues |
| [20 — Limitations & Technical Decisions](20-limitations-and-technical-decisions.md) | Known bugs, architectural trade-offs, design decisions, and roadmap |
| [21 — Repository Analysis Limitations](21-repository-analysis-limitations.md) | Detailed audit of missing/empty files and analysis boundaries |

---

*Return to the [Root README](../README.md).*
