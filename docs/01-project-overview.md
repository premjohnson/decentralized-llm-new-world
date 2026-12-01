# 01 — Project Overview

## Introduction

**Decentralized LLM** is a distributed machine learning and LLM orchestration platform designed to coordinate heterogeneous compute workers for federated LoRA fine-tuning, Federated Averaging (FedAvg) adapter aggregation, causal language model evaluation, local GGUF inference, and immutable training provenance logging on the Solana blockchain.

## Problem Statement

Training, evaluating, and serving large language models across distributed nodes introduces several coordination and trust challenges:

1. **Task Distribution & Concurrency**: Multiple workers polling a shared queue must claim tasks atomically without double-assignment, while federated training jobs must distribute dataset partitions across distinct online workers.
2. **Multi-Stage Federated Lifecycle**: A distributed training job is not complete when local workers finish training—local LoRA adapters must be collected, weighted-averaged via FedAvg based on each worker's sample count, and persisted as a global checkpoint.
3. **Fault Tolerance & Stale Workers**: Compute workers can crash or lose connectivity mid-task; the control plane must detect offline workers via heartbeats and recover timed-out tasks for retry without manual intervention.
4. **Verifiable Provenance**: Decentralized training requires a tamper-evident audit trail linking dataset hashes, model metadata, worker counts, and round artifacts on-chain without blocking PostgreSQL transactions on slow or unreliable RPC calls.

## Objectives

Based on the verified codebase, the system targets the following engineering objectives:

- **PostgreSQL-backed Control Plane (`apps/coordinator`)**: Provide a Fastify REST API and background workers for worker lifecycle management, job/task scheduling, task recovery, artifact tracking, and model version gating.
- **Distributed Locking (`Redis`)**: Coordinate multi-instance Coordinator background loops (`scheduler:global-lock`, `tasks:recovery:global-lock`) using atomic Redis locks with Lua-verified release.
- **Python Compute Worker (`apps/worker`)**: Detect local CPU/RAM/NVIDIA GPU hardware, maintain independent heartbeats, and execute `training` (PEFT LoRA), `aggregation` (FedAvg `.safetensors`), `evaluation` (perplexity/loss), and `inference` (`llama.cpp` GGUF) workloads.
- **On-Chain Audit Registry (`blockchain-training-registry`)**: Record training job metadata and round hashes on Solana using deterministic Program Derived Addresses (PDAs) and a transactional PostgreSQL outbox (`blockchain_outbox`).

## Capability Verification Summary

| Subsystem / Capability | Status | Evidence in Working Copy |
| :--- | :--- | :--- |
| Coordinator HTTP API & Background Workers | **VERIFIED IMPLEMENTATION** | `apps/coordinator/src/app.ts`, `server.ts`, `modules/*` |
| PostgreSQL Schema & Migrations (`001`–`008`) | **VERIFIED IMPLEMENTATION** | `apps/coordinator/src/db/migrations/*.sql` |
| Redis Distributed Locking | **VERIFIED IMPLEMENTATION** | `apps/coordinator/src/redis/lock.ts` |
| Worker Registration, Heartbeat & Health Monitor | **VERIFIED IMPLEMENTATION** | `apps/coordinator/src/modules/workers/*`, `apps/worker/src/main.py` |
| Distributed LoRA Fine-Tuning & Dataset Partitioning | **VERIFIED IMPLEMENTATION** | `apps/coordinator/src/modules/jobs/job.service.ts`, `apps/worker/src/training/*` |
| Automatic Aggregation Task Triggering & FedAvg | **VERIFIED IMPLEMENTATION** | `apps/coordinator/src/modules/jobs/task.service.ts`, `apps/worker/src/aggregation/*` |
| Model Evaluation (Loss & Perplexity) | **VERIFIED IMPLEMENTATION** | `apps/worker/src/evaluation/*` |
| Standalone Worker Inference HTTP API | **VERIFIED IMPLEMENTATION** | `apps/worker/src/server.py`, `apps/worker/src/api/app.py` |
| Task-Based Inference Execution via Worker Daemon | **PARTIALLY VERIFIED** | `apps/worker/src/tasks/executor.py` has a method/field mismatch with `inference/types.py` and `inference/service.py` |
| Model Registry & Inference Readiness Gating | **VERIFIED IMPLEMENTATION** | `apps/coordinator/src/modules/models/*`, `job.service.ts` |
| Solana Anchor Training Registry Program | **VERIFIED IMPLEMENTATION** | `blockchain-training-registry/programs/blockchain-training-registry/src/lib.rs` |
| Transactional Outbox (`REGISTER_JOB`) | **VERIFIED IMPLEMENTATION** | `job.service.ts`, `blockchain.outbox.processor.ts`, `blockchain.client.ts` |
| Outbox Triggers for `UPDATE_STATUS` & `RECORD_ROUND` | **PARTIALLY VERIFIED** | Processor, DB schema, and Anchor program support them, but no Coordinator service enqueues them yet |
| Web Dashboard (`apps/dashboard/`) | **NOT AVAILABLE IN WORKING COPY** | Directory exists and is empty |
| Shared Schemas / Crypto (`shared/`), `ml/`, `docker/` | **NOT AVAILABLE IN WORKING COPY** | Directories exist and are empty |
