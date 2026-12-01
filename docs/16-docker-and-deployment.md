# 16 — Docker & Deployment

## 1. Local Infrastructure (`docker-compose.yml`)

**Status:** **VERIFIED IMPLEMENTATION**

`docker-compose.yml` provisions the two stateful backing services required by the Coordinator:

| Service | Image | Container Name | Ports | Persistence / Healthcheck |
| :--- | :--- | :--- | :--- | :--- |
| `postgres` | `postgres:17` | `decentralized-llm-postgres` | `5433:5432` | Volume `postgres_data:/var/lib/postgresql/data`; `pg_isready -U llm_app -d decentralized_llm` (5s interval, 10 retries) |
| `redis` | `redis:7-alpine` | `decentralized-llm-redis` | `6379:6379` | Volume `redis_data:/data`; AOF persistence (`--appendonly yes --appendfsync everysec`); `redis-cli ping` |

Both services use `restart: unless-stopped`.

> **Port Note:** PostgreSQL is exposed on host port **`5433`** (mapped to container `5432`), matching `DATABASE_PORT` default `5433` in `apps/coordinator/src/config/env.ts`.

---

## 2. Missing Containerization & Infra Assets

**Status:** **NOT AVAILABLE IN WORKING COPY**

- `docker/` is empty: there are no `Dockerfile`s for `apps/coordinator` or `apps/worker`, nor a full-stack Compose file running the application services in containers.
- `infrastructure/postgres/` is empty: database schema initialization is performed via `apps/coordinator/src/db/migrate.ts` (`npm run db:migrate`) rather than Postgres `/docker-entrypoint-initdb.d` scripts.

---

## 3. Application Deployment Topology

In the verified configuration, components run as host/WSL processes connected to Dockerized PostgreSQL & Redis:

1. **Docker**: PostgreSQL 17 (`:5433`) + Redis 7 (`:6379`).
2. **Coordinator (`apps/coordinator`)**: Node.js `>=22.0.0`, built with `npm run build` (`tsc` → `dist/`) and started with `npm start` (`node dist/server.js`) or `npm run dev` (`tsx watch src/server.ts`), listening on `0.0.0.0:4000`.
3. **Worker Daemon (`apps/worker`)**: Python process running `python src/main.py` (with `PYTHONPATH=src` or executed from `src/`), requiring CUDA/PyTorch for GPU acceleration and access to `models/qwen2.5-1.5b-instruct-q4_k_m.gguf`.
4. **Worker Inference Server (optional)**: `python src/server.py` running Uvicorn on `0.0.0.0:8000`.
5. **Solana Smart Contract (`blockchain-training-registry`)**:
   - Configured in `Anchor.toml` for `cluster = "devnet"` with wallet `~/.config/solana/id.json` and program ID `AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT`.
   - `blockchain-training-registry/.anchor/program-logs/` confirms prior execution against `AqSVCKJqFTNmnRofWKPSvBxVMXtNohn9i1dXhHCCUskT` on Solana.
