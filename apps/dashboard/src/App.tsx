
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  ArrowRight,
  Blocks,
  Box,
  Cpu,
  LayoutDashboard,
  Menu,
  Network,
  Search,
  X,
} from "lucide-react";
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
} from "recharts";
import "./App.css";
import {
  createJob,
  fetchCoordinatorHealth,
  fetchJobs,
  fetchWorkerTelemetry,
  fetchWorkers,
  type TrainingJob,
  type Worker,
  type WorkerTelemetry,
} from "./api";

const navigation = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Training", icon: Activity },
  { label: "Compute Nodes", icon: Cpu },
  { label: "Model Registry", icon: Box },
  { label: "Network Ledger", icon: Blocks },
];

function formatRelativeTime(value: string | null | undefined): string {
  if (!value) return "—";

  const timestamp = new Date(value).getTime();
  if (Number.isNaN(timestamp)) return "—";

  const seconds = Math.max(
    0,
    Math.floor((Date.now() - timestamp) / 1000),
  );

  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;

  return `${Math.floor(seconds / 86400)}d ago`;
}

function formatMegabytes(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";

  return value >= 1024
    ? `${(value / 1024).toFixed(1)} GB`
    : `${Math.round(value)} MB`;
}

function formatPercent(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

function formatStatus(status: TrainingJob["status"]): string {
  const labels: Record<TrainingJob["status"], string> = {
    pending: "Queued",
    running: "Running",
    completed: "Completed",
    failed: "Failed",
    cancelled: "Cancelled",
  };

  return labels[status] ?? status;
}

function statusClass(status: TrainingJob["status"]): string {
  switch (status) {
    case "running":
      return "job-training";
    case "pending":
      return "job-queued";
    case "completed":
      return "job-completed";
    case "failed":
      return "job-failed";
    default:
      return "";
  }
}

function App() {
  const [page, setPage] = useState("Overview");
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [currentTime, setCurrentTime] = useState(() => Date.now());
  const [liveJobs, setLiveJobs] = useState<TrainingJob[]>([]);
  const [liveWorkers, setLiveWorkers] = useState<Worker[]>([]);
  const [liveTelemetry, setLiveTelemetry] = useState<WorkerTelemetry[]>([]);
  const [telemetryHistory, setTelemetryHistory] = useState<
    { time: string; cpu: number }[]
  >([]);

  const [apiState, setApiState] = useState<
    "loading" | "connected" | "error"
  >("loading");
  const [apiError, setApiError] = useState("");
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);

  // Training form state
  const [showJobForm, setShowJobForm] = useState(false);
  const [jobFilter, setJobFilter] = useState("all");
  const [jobName, setJobName] = useState("");
  const [modelName, setModelName] = useState("");
  const [datasetName, setDatasetName] = useState("");
  const [datasetText, setDatasetText] = useState("");
  const [epochs, setEpochs] = useState("3");
  const [batchSize, setBatchSize] = useState("4");
  const [learningRate, setLearningRate] = useState("0.0002");
  const [workersRequested, setWorkersRequested] = useState("1");
  const [submittingJob, setSubmittingJob] = useState(false);
  const [jobFormError, setJobFormError] = useState("");
  const [jobFormSuccess, setJobFormSuccess] = useState("");

  // Refresh Coordinator data every 15 seconds.
  useEffect(() => {
    let cancelled = false;

    async function loadDashboard() {
      try {
        const [jobsResult, workersResult, healthy] = await Promise.all([
          fetchJobs(),
          fetchWorkers(),
          fetchCoordinatorHealth(),
        ]);

        let telemetryResult: WorkerTelemetry[] = [];

        try {
          telemetryResult = await fetchWorkerTelemetry();
        } catch (error) {
          console.warn(
            "Worker telemetry is temporarily unavailable",
            error,
          );
        }

        if (!healthy) {
          throw new Error("Coordinator health check failed");
        }

        if (cancelled) return;

        setLiveJobs(jobsResult);
        setLiveWorkers(workersResult);
        setLiveTelemetry(telemetryResult);

        setTelemetryHistory((previous) => {
          const onlineIds = new Set(
            workersResult
              .filter((worker) => worker.status === "online")
              .map((worker) => worker.workerId),
          );

          const now = Date.now();

          const readings = telemetryResult.filter((item) => {
            const receivedAt = new Date(item.receivedAt).getTime();

            return (
              onlineIds.has(item.workerId) &&
              item.cpuUsagePercent !== null &&
              Number.isFinite(receivedAt) &&
              now - receivedAt >= 0 &&
              now - receivedAt <= 45_000
            );
          });

          if (readings.length === 0) return previous;

          const cpu =
            readings.reduce(
              (sum, item) => sum + (item.cpuUsagePercent ?? 0),
              0,
            ) / readings.length;

          const point = {
            time: new Date().toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
              second: "2-digit",
            }),
            cpu: Math.round(cpu * 10) / 10,
          };

          return [...previous, point].slice(-20);
        });

        setApiState("connected");
        setApiError("");
        setLastUpdated(new Date().toISOString());
      } catch (error) {
        if (cancelled) return;

        setApiState("error");
        setApiError(
          error instanceof Error
            ? error.message
            : "Unable to reach the Coordinator",
        );
      }
    }

    void loadDashboard();

    const intervalId = window.setInterval(() => {
      setCurrentTime(Date.now());
      void loadDashboard();
    }, 15_000);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, []);

  const visibleJobs = useMemo(() => {
    const query = search.trim().toLowerCase();

    if (!query) return liveJobs;

    return liveJobs.filter((job) =>
      [
        job.jobId,
        job.name,
        job.modelName,
        job.jobType,
        job.status,
        job.datasetName ?? "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [liveJobs, search]);

  const activeWorkers = liveWorkers.filter(
    (worker) => worker.status === "online",
  ).length;

  // The Coordinator does not yet expose a dedicated model-list endpoint.
  const modelsInJobs = new Set(
    liveJobs.map((job) => job.modelName).filter(Boolean),
  ).size;

const freshTelemetry = useMemo(() => {
  const onlineIds = new Set(
    liveWorkers
      .filter((worker) => worker.status === "online")
      .map((worker) => worker.workerId),
  );

  return liveTelemetry.filter((item) => {
    const receivedAt = new Date(item.receivedAt).getTime();

    return (
      onlineIds.has(item.workerId) &&
      Number.isFinite(receivedAt) &&
      currentTime - receivedAt >= 0 &&
      currentTime - receivedAt <= 45_000
    );
  });
}, [liveTelemetry, liveWorkers, currentTime]);

  const cpuReadings = freshTelemetry
    .map((item) => item.cpuUsagePercent)
    .filter((value): value is number => value !== null);

  const gpuReadings = freshTelemetry
    .map((item) => item.gpuUtilizationPercent)
    .filter((value): value is number => value !== null);

  const cpuUtilization = cpuReadings.length
    ? cpuReadings.reduce((sum, value) => sum + value, 0) /
      cpuReadings.length
    : null;

  const gpuUtilization = gpuReadings.length
    ? gpuReadings.reduce((sum, value) => sum + value, 0) /
      gpuReadings.length
    : null;

  const memoryReadings = freshTelemetry.filter(
    (item) =>
      item.memoryUsedMb !== null &&
      item.memoryTotalMb !== null &&
      item.memoryTotalMb > 0,
  );

  const memoryUsedMb = memoryReadings.reduce(
    (sum, item) => sum + (item.memoryUsedMb ?? 0),
    0,
  );

  const memoryTotalMb = memoryReadings.reduce(
    (sum, item) => sum + (item.memoryTotalMb ?? 0),
    0,
  );

  const memoryPercent =
    memoryTotalMb > 0 ? (memoryUsedMb / memoryTotalMb) * 100 : null;

  const statusCounts = {
    all: liveJobs.length,
    pending: liveJobs.filter((job) => job.status === "pending").length,
    running: liveJobs.filter((job) => job.status === "running").length,
    completed: liveJobs.filter((job) => job.status === "completed").length,
    failed: liveJobs.filter((job) => job.status === "failed").length,
    cancelled: liveJobs.filter((job) => job.status === "cancelled").length,
  };

  async function handleCreateJob(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setJobFormError("");
    setJobFormSuccess("");

    const trimmedName = jobName.trim();
    const trimmedModel = modelName.trim();

    if (!trimmedName || !trimmedModel) {
      setJobFormError("Job name and model name are required.");
      return;
    }

    const dataset = datasetText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    if (dataset.length === 0) {
      setJobFormError("Add at least one dataset entry.");
      return;
    }

    const parsedEpochs = Number(epochs);
    const parsedBatchSize = Number(batchSize);
    const parsedLearningRate = Number(learningRate);
    const parsedWorkers = Number(workersRequested);

    if (
      !Number.isInteger(parsedEpochs) ||
      parsedEpochs < 1 ||
      !Number.isInteger(parsedBatchSize) ||
      parsedBatchSize < 1 ||
      !Number.isFinite(parsedLearningRate) ||
      parsedLearningRate <= 0 ||
      !Number.isInteger(parsedWorkers) ||
      parsedWorkers < 1 ||
      parsedWorkers > 100
    ) {
      setJobFormError("Check the training parameters and try again.");
      return;
    }

    setSubmittingJob(true);

    try {
      const createdJob = await createJob({
        name: trimmedName,
        jobType: "training",
        modelName: trimmedModel,
        ...(datasetName.trim()
          ? { datasetName: datasetName.trim() }
          : {}),
        config: {
          dataset,
          epochs: parsedEpochs,
          batchSize: parsedBatchSize,
          learningRate: parsedLearningRate,
          workers: parsedWorkers,
        },
      });

      setLiveJobs((previous) => [
        createdJob,
        ...previous.filter((job) => job.jobId !== createdJob.jobId),
      ]);

      setJobFormSuccess("Training job created successfully.");
      setJobName("");
      setModelName("");
      setDatasetName("");
      setDatasetText("");
      setShowJobForm(false);
    } catch (error) {
      setJobFormError(
        error instanceof Error
          ? error.message
          : "Unable to create the training job.",
      );
    } finally {
      setSubmittingJob(false);
    }
  }

  function navigate(label: string) {
    setPage(label);
    setMenuOpen(false);
  }

  return (
    <main className="lux-app">
      {menuOpen && (
        <button
          className="mobile-scrim"
          aria-label="Close menu"
          onClick={() => setMenuOpen(false)}
        />
      )}

      <header className="lux-header">
        <button
          className="mobile-menu"
          aria-label="Toggle navigation"
          onClick={() => setMenuOpen((open) => !open)}
        >
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>

        <button className="wordmark" onClick={() => navigate("Overview")}>
          <span className="wordmark-name">VELARA</span>
          <span className="wordmark-sub">DECENTRALLM</span>
        </button>

        <nav className={`lux-nav ${menuOpen ? "lux-nav-open" : ""}`}>
          {navigation.map(({ label, icon: Icon }) => (
            <button
              key={label}
              onClick={() => navigate(label)}
              className={page === label ? "lux-nav-active" : ""}
            >
              <Icon size={14} className="nav-icon" />
              {label}
            </button>
          ))}
        </nav>

        <div className="header-tools">
          {searchOpen && (
            <input
              className="header-search"
              aria-label="Search jobs"
              placeholder="Search jobs..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          )}

          <button
            className="header-icon"
            aria-label="Toggle search"
            onClick={() => setSearchOpen((open) => !open)}
          >
            <Search size={17} />
          </button>

          <span
            className={`connection-indicator ${apiState}`}
            title={
              apiState === "connected"
                ? "Coordinator connected"
                : apiState === "loading"
                  ? "Connecting to Coordinator"
                  : apiError
            }
          >
            <i />
            {apiState === "connected"
              ? "LIVE"
              : apiState === "loading"
                ? "CONNECTING"
                : "OFFLINE"}
          </span>
        </div>
      </header>

      {apiState === "error" && (
        <div className="api-alert" role="status">
          Coordinator connection issue: {apiError}. Retrying automatically.
        </div>
      )}

      {/* OVERVIEW */}
      {page === "Overview" && (
        <>
          <section className="hero">
            <div className="hero-image" />
            <div className="hero-vignette" />

            <div className="hero-copy">
              <div className="eyebrow">
                <i /> DECENTRALIZED INTELLIGENCE / 001
              </div>

              <h1>
                Compute without <span>boundaries.</span>
              </h1>

              <p>
                A distributed training network built for open collaboration,
                <br />
                verifiable compute, and the next generation of models.
              </p>

              <button
                className="launch-button"
                onClick={() => {
                  navigate("Training");
                  setShowJobForm(true);
                }}
              >
                LAUNCH TRAINING JOB <ArrowRight size={15} />
              </button>

              <div className="hero-tags">
                <span>OPEN NETWORK</span>
                <b>·</b>
                <span>GPU-AWARE</span>
                <b>·</b>
                <span>VERIFIABLE</span>
              </div>
            </div>

            <div className="hero-side-note">
              <span>NETWORK STATUS</span>
              <strong>
                {apiState === "connected"
                  ? "OPERATIONAL"
                  : apiState.toUpperCase()}
              </strong>
            </div>

            <div className="hero-index">
              <span className="hero-index-active">01 / OVERVIEW</span>
              <span>02 / TRAINING</span>
              <span>03 / COMPUTE</span>
            </div>

            <div className="hero-bottom-note">
              <span>DECENTRALLM</span>
              <span>
                {lastUpdated
                  ? `UPDATED ${formatRelativeTime(lastUpdated).toUpperCase()}`
                  : "AWAITING TELEMETRY"}
              </span>
            </div>
          </section>

          <section className="metrics-strip">
            <div className="metric">
              <Activity className="metric-icon" size={18} />
              <div>
                <div className="metric-label">TOTAL JOBS</div>
                <div className="metric-value">{liveJobs.length}</div>
                <div className="metric-change">Live Coordinator data</div>
              </div>
            </div>

            <div className="metric">
              <Cpu className="metric-icon" size={18} />
              <div>
                <div className="metric-label">ONLINE NODES</div>
                <div className="metric-value">{activeWorkers}</div>
                <div className="metric-change">Registered workers online</div>
              </div>
            </div>

            <div className="metric metric-utilization">
              <div className="utilization-ring">
                <span>{formatPercent(cpuUtilization)}</span>
              </div>
              <div className="utilization-copy">
                <div className="metric-label">CPU UTILIZATION</div>
                <div className="util-line">
                  GPU <strong>{formatPercent(gpuUtilization)}</strong>
                </div>
                <div className="util-line">
                  MEMORY <strong>{formatPercent(memoryPercent)}</strong>
                </div>
              </div>
            </div>

            <div className="metric activity-metric">
              <div className="activity-content">
                <div className="metric-label">CPU TELEMETRY</div>
                <div className="activity-chart">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={telemetryHistory}>
                      <defs>
                        <linearGradient
                          id="cpuFill"
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop offset="0%" stopOpacity={0.4} />
                          <stop offset="100%" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <XAxis dataKey="time" hide />
                      <Tooltip
                        contentStyle={{
                          background: "#101116",
                          border: "1px solid #30323a",
                          fontSize: 11,
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="cpu"
                        stroke="#397fff"
                        fill="url(#cpuFill)"
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
                <small>
                  {telemetryHistory.length
                    ? `${telemetryHistory.length} recent readings`
                    : "Waiting for live readings"}
                </small>
              </div>
            </div>
          </section>

          <section className="lower-grid">
            <div className="mission-panel">
              <div className="mission-art" />
              <div className="mission-content">
                <div className="eyebrow">
                  <i /> THE MISSION
                </div>
                <h2>Intelligence is better when it is shared.</h2>
                <p>
                  Coordinate compute, training, and model collaboration across
                  a distributed network.
                </p>
                <button
                  className="learn-link"
                  onClick={() => navigate("Network Ledger")}
                >
                  EXPLORE THE NETWORK <ArrowRight size={13} />
                </button>
              </div>
              <div className="mission-coordinate">VELARA / DECENTRALLM</div>
            </div>

            <div className="jobs-panel">
              <div className="section-heading">
                <div>
                  <h2>RECENT WORKLOADS</h2>
                  <span>Latest jobs from the Coordinator</span>
                </div>
                <button onClick={() => navigate("Training")}>
                  View all <ArrowRight size={13} />
                </button>
              </div>

              <div className="lux-table-wrap">
                <table className="lux-table">
                  <thead>
                    <tr>
                      <th>JOB</th>
                      <th>MODEL</th>
                      <th>STATUS</th>
                      <th>CREATED</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleJobs.slice(0, 5).map((job) => (
                      <tr key={job.jobId}>
                        <td>
                          <div>{job.name}</div>
                          <span className="job-id">
                            {job.jobId.slice(0, 8)}
                          </span>
                        </td>
                        <td>{job.modelName}</td>
                        <td>
                          <span
                            className={`job-status ${statusClass(job.status)}`}
                          >
                            <i />
                            {formatStatus(job.status)}
                          </span>
                        </td>
                        <td className="time-cell">
                          {formatRelativeTime(job.createdAt)}
                        </td>
                      </tr>
                    ))}
                    {visibleJobs.length === 0 && (
                      <tr>
                        <td colSpan={4} className="empty-row">
                          No jobs found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="jobs-footnote">
                <span>{liveJobs.length} TOTAL JOBS</span>
                <span>AUTO-REFRESH 15S</span>
              </div>
            </div>

            <aside className="overview-aside">
              <div className="section-heading">
                <div>
                  <h2>NETWORK PULSE</h2>
                  <span>Current node health</span>
                </div>
              </div>
              <div className="pulse-stat">
                <span>Online nodes</span>
                <strong>{activeWorkers}</strong>
              </div>
              <div className="pulse-stat">
                <span>Models referenced</span>
                <strong>{modelsInJobs}</strong>
              </div>
              <div className="pulse-stat">
                <span>Fresh telemetry</span>
                <strong>{freshTelemetry.length}</strong>
              </div>
              <button
                className="learn-link"
                onClick={() => navigate("Compute Nodes")}
              >
                VIEW COMPUTE NODES <ArrowRight size={13} />
              </button>
            </aside>
          </section>
        </>
      )}

      {/* TRAINING */}
      {page === "Training" && (
        <section className="training-page">
          <div className="training-page-heading">
            <div>
              <div className="eyebrow">
                <i /> DISTRIBUTED COMPUTE / TRAINING
              </div>
              <h1>
                Training <span>Jobs</span>
              </h1>
              <p>
                Create and monitor distributed model training workloads.
              </p>
            </div>

            <button
              className="launch-button"
              onClick={() => {
                setJobFormError("");
                setJobFormSuccess("");
                setShowJobForm((open) => !open);
              }}
            >
              {showJobForm ? "CLOSE FORM" : "LAUNCH TRAINING JOB"}
              <ArrowRight size={15} />
            </button>
          </div>

          <div className="training-summary">
            {[
              { label: "TOTAL JOBS", value: statusCounts.all },
              { label: "QUEUED", value: statusCounts.pending },
              { label: "RUNNING", value: statusCounts.running },
              { label: "COMPLETED", value: statusCounts.completed },
            ].map((item) => (
              <div className="training-summary-card" key={item.label}>
                <span>{item.label}</span>
                <strong>{item.value}</strong>
              </div>
            ))}
          </div>

          {jobFormError && (
            <p className="training-message training-error" role="alert">
              {jobFormError}
            </p>
          )}

          {jobFormSuccess && (
            <p className="training-message training-success" role="status">
              {jobFormSuccess}
            </p>
          )}

          {showJobForm && (
            <form className="training-form" onSubmit={handleCreateJob}>
              <div className="training-form-heading">
                <h2>Configure Training</h2>
                <span>NEW WORKLOAD</span>
              </div>

              <div className="training-form-grid">
                <label>
                  Job name *
                  <input
                    value={jobName}
                    onChange={(event) => setJobName(event.target.value)}
                    maxLength={255}
                    required
                    placeholder="e.g. llama-finetune-v1"
                  />
                </label>

                <label>
                  Model name *
                  <input
                    value={modelName}
                    onChange={(event) => setModelName(event.target.value)}
                    maxLength={255}
                    required
                    placeholder="e.g. llama-3-8b"
                  />
                </label>

                <label>
                  Dataset name
                  <input
                    value={datasetName}
                    onChange={(event) => setDatasetName(event.target.value)}
                    maxLength={255}
                    placeholder="Optional dataset label"
                  />
                </label>

                <label>
                  Requested workers
                  <input
                    type="number"
                    min="1"
                    max="100"
                    value={workersRequested}
                    onChange={(event) =>
                      setWorkersRequested(event.target.value)
                    }
                    required
                  />
                </label>

                <label>
                  Epochs
                  <input
                    type="number"
                    min="1"
                    value={epochs}
                    onChange={(event) => setEpochs(event.target.value)}
                    required
                  />
                </label>

                <label>
                  Batch size
                  <input
                    type="number"
                    min="1"
                    value={batchSize}
                    onChange={(event) => setBatchSize(event.target.value)}
                    required
                  />
                </label>

                <label>
                  Learning rate
                  <input
                    type="number"
                    min="0.00000001"
                    step="any"
                    value={learningRate}
                    onChange={(event) => setLearningRate(event.target.value)}
                    required
                  />
                </label>

                <label className="training-dataset-field">
                  Dataset entries * — one entry per line
                  <textarea
                    value={datasetText}
                    onChange={(event) => setDatasetText(event.target.value)}
                    rows={5}
                    required
                    placeholder={
                      "Example training record 1\nExample training record 2"
                    }
                  />
                </label>
              </div>

              <div className="training-form-actions">
                <button
                  type="button"
                  className="training-cancel"
                  onClick={() => setShowJobForm(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="launch-button"
                  disabled={submittingJob}
                >
                  {submittingJob ? "SUBMITTING..." : "CREATE JOB"}
                  <ArrowRight size={15} />
                </button>
              </div>
            </form>
          )}

          <div className="training-jobs-panel">
            <div className="training-toolbar">
              <div>
                <h2>Workload Registry</h2>
                <p>Live jobs returned by the Coordinator API</p>
              </div>

              <select
                aria-label="Filter jobs by status"
                value={jobFilter}
                onChange={(event) => setJobFilter(event.target.value)}
              >
                <option value="all">All statuses</option>
                <option value="pending">Queued</option>
                <option value="running">Running</option>
                <option value="completed">Completed</option>
                <option value="failed">Failed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>

            <div className="lux-table-wrap">
              <table className="lux-table">
                <thead>
                  <tr>
                    <th>JOB</th>
                    <th>TYPE</th>
                    <th>MODEL</th>
                    <th>DATASET</th>
                    <th>STATUS</th>
                    <th>CREATED</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleJobs
                    .filter(
                      (job) =>
                        jobFilter === "all" || job.status === jobFilter,
                    )
                    .map((job) => (
                      <tr key={job.jobId}>
                        <td>
                          <div>{job.name}</div>
                          <span className="job-id">
                            {job.jobId.slice(0, 8)}
                          </span>
                        </td>
                        <td>{job.jobType}</td>
                        <td>{job.modelName}</td>
                        <td>{job.datasetName || "—"}</td>
                        <td>
                          <span
                            className={`job-status ${statusClass(job.status)}`}
                          >
                            <i />
                            {formatStatus(job.status)}
                          </span>
                        </td>
                        <td className="time-cell">
                          {formatRelativeTime(job.createdAt)}
                        </td>
                      </tr>
                    ))}

                  {visibleJobs.filter(
                    (job) =>
                      jobFilter === "all" || job.status === jobFilter,
                  ).length === 0 && (
                    <tr>
                      <td className="empty-row" colSpan={6}>
                        No jobs match this filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="jobs-footnote">
              <span>{liveJobs.length} JOBS IN COORDINATOR</span>
              <span>REFRESHES EVERY 15 SECONDS</span>
            </div>
          </div>
        </section>
      )}

      {/* COMPUTE NODES */}
      {page === "Compute Nodes" && (
        <section className="compute-page">
          <div className="training-page-heading">
            <div>
              <div className="eyebrow">
                <i /> NETWORK / COMPUTE
              </div>
              <h1>
                Compute <span>Nodes</span>
              </h1>
              <p>
                Worker availability, hardware capabilities, and recent
                telemetry.
              </p>
            </div>
          </div>

          <div className="training-summary">
            <div className="training-summary-card">
              <span>REGISTERED WORKERS</span>
              <strong>{liveWorkers.length}</strong>
            </div>
            <div className="training-summary-card">
              <span>ONLINE</span>
              <strong>{activeWorkers}</strong>
            </div>
            <div className="training-summary-card">
              <span>GPU NODES</span>
              <strong>
                {liveWorkers.filter((worker) => worker.capabilities.gpu).length}
              </strong>
            </div>
            <div className="training-summary-card">
              <span>FRESH TELEMETRY</span>
              <strong>{freshTelemetry.length}</strong>
            </div>
          </div>

          <div className="compute-node-grid">
            {liveWorkers.map((worker) => {
              const telemetry = liveTelemetry.find(
                (item) => item.workerId === worker.workerId,
              );

              const fresh = freshTelemetry.some(
                (item) => item.workerId === worker.workerId,
              );

              const bar = (value: number | null) => ({
                width: `${Math.max(0, Math.min(100, value ?? 0))}%`,
              });

              return (
                <article
                  className="compute-node-card"
                  key={worker.workerId}
                >
                  <div className="compute-node-top">
                    <div className="compute-node-icon">
                      <Cpu size={20} />
                    </div>
                    <span className={`node-status ${worker.status}`}>
                      {worker.status}
                    </span>
                  </div>

                  <h2>{worker.hostname}</h2>
                  <p className="job-id">{worker.workerId}</p>

                  <div className="node-specs">
                    <span>{worker.capabilities.cpuCores} CPU cores</span>
                    <span>{formatMegabytes(worker.capabilities.memoryMb)}</span>
                    <span>
                      {worker.capabilities.gpu
                        ? worker.capabilities.gpuModel || "GPU available"
                        : "CPU only"}
                    </span>
                  </div>

                  <div className="node-meter">
                    <div>
                      <span>CPU USAGE</span>
                      <strong>
                        {fresh
                          ? formatPercent(telemetry?.cpuUsagePercent)
                          : "—"}
                      </strong>
                    </div>
                    <div className="node-meter-track">
                      <i
                        style={bar(
                          fresh
                            ? telemetry?.cpuUsagePercent ?? null
                            : null,
                        )}
                      />
                    </div>
                  </div>

                  <div className="node-meter">
                    <div>
                      <span>MEMORY USED</span>
                      <strong>
                        {fresh
                          ? `${formatMegabytes(telemetry?.memoryUsedMb)} / ${formatMegabytes(telemetry?.memoryTotalMb)}`
                          : "—"}
                      </strong>
                    </div>
                    <div className="node-meter-track">
                      <i
                        style={bar(
                          fresh &&
                            telemetry?.memoryUsedMb != null &&
                            telemetry.memoryTotalMb
                            ? (telemetry.memoryUsedMb /
                                telemetry.memoryTotalMb) *
                                100
                            : null,
                        )}
                      />
                    </div>
                  </div>

                  {worker.capabilities.gpu && (
                    <div className="node-meter">
                      <div>
                        <span>GPU UTILIZATION</span>
                        <strong>
                          {fresh
                            ? formatPercent(telemetry?.gpuUtilizationPercent)
                            : "—"}
                        </strong>
                      </div>
                      <div className="node-meter-track">
                        <i
                          style={bar(
                            fresh
                              ? telemetry?.gpuUtilizationPercent ?? null
                              : null,
                          )}
                        />
                      </div>
                    </div>
                  )}

                  <div className="node-footer">
                    <span>
                      {fresh
                        ? "TELEMETRY FRESH"
                        : "WAITING FOR TELEMETRY"}
                    </span>
                    <span>{formatRelativeTime(telemetry?.receivedAt)}</span>
                  </div>
                </article>
              );
            })}

            {liveWorkers.length === 0 && (
              <div className="training-empty">
                No workers registered yet. Start a worker and wait for the
                next refresh.
              </div>
            )}
          </div>
        </section>
      )}

      {/* MODEL REGISTRY */}
      {page === "Model Registry" && (
        <section className="training-page">
          <div className="training-page-heading">
            <div>
              <div className="eyebrow">
                <i /> MODEL OPERATIONS
              </div>
              <h1>
                Model <span>Registry</span>
              </h1>
              <p>Models currently referenced by Coordinator jobs.</p>
            </div>
          </div>

          <div className="training-jobs-panel">
            <div className="training-toolbar">
              <div>
                <h2>Referenced Models</h2>
                <p>
                  The current Coordinator API does not expose a dedicated
                  model-list endpoint.
                </p>
              </div>
            </div>

            <div className="lux-table-wrap">
              <table className="lux-table">
                <thead>
                  <tr>
                    <th>MODEL</th>
                    <th>RELATED JOBS</th>
                    <th>RUNNING</th>
                    <th>COMPLETED</th>
                  </tr>
                </thead>
                <tbody>
                  {[...new Set(
                    liveJobs.map((job) => job.modelName).filter(Boolean),
                  )].map((model) => {
                    const jobs = liveJobs.filter(
                      (job) => job.modelName === model,
                    );

                    return (
                      <tr key={model}>
                        <td>{model}</td>
                        <td>{jobs.length}</td>
                        <td>
                          {jobs.filter((job) => job.status === "running").length}
                        </td>
                        <td>
                          {jobs.filter((job) => job.status === "completed").length}
                        </td>
                      </tr>
                    );
                  })}

                  {modelsInJobs === 0 && (
                    <tr>
                      <td colSpan={4} className="empty-row">
                        No models referenced by jobs yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* NETWORK LEDGER */}
      {page === "Network Ledger" && (
        <section className="training-page">
          <div className="training-page-heading">
            <div>
              <div className="eyebrow">
                <i /> NETWORK / AUDIT TRAIL
              </div>
              <h1>
                Network <span>Ledger</span>
              </h1>
              <p>Blockchain training registry activity.</p>
            </div>
          </div>

          <div className="ledger-notice">
            <Network size={22} />
            <div>
              <h2>On-chain events are not connected yet</h2>
              <p>
                This page is a placeholder until a ledger-events API is
                available. No sample events are presented as live blockchain
                data.
              </p>
            </div>
          </div>

          <div className="training-jobs-panel">
            <div className="training-toolbar">
              <div>
                <h2>Recent Training Jobs</h2>
                <p>
                  Coordinator records shown separately from on-chain events.
                </p>
              </div>
            </div>

            <div className="lux-table-wrap">
              <table className="lux-table">
                <thead>
                  <tr>
                    <th>JOB</th>
                    <th>MODEL</th>
                    <th>STATUS</th>
                    <th>CREATED</th>
                  </tr>
                </thead>
                <tbody>
                  {liveJobs.slice(0, 10).map((job) => (
                    <tr key={job.jobId}>
                      <td>{job.name}</td>
                      <td>{job.modelName}</td>
                      <td>
                        <span
                          className={`job-status ${statusClass(job.status)}`}
                        >
                          <i />
                          {formatStatus(job.status)}
                        </span>
                      </td>
                      <td>{formatRelativeTime(job.createdAt)}</td>
                    </tr>
                  ))}

                  {liveJobs.length === 0 && (
                    <tr>
                      <td colSpan={4} className="empty-row">
                        No Coordinator jobs available.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      <footer className="lux-footer">
        <span>VELARA / DECENTRALLM</span>
        <span>
          COORDINATOR{" "}
          {apiState === "connected" ? "CONNECTED" : apiState.toUpperCase()}
        </span>
        <span>
          {lastUpdated
            ? `LAST UPDATED ${new Date(lastUpdated).toLocaleTimeString()}`
            : "WAITING FOR FIRST SYNC"}
        </span>
      </footer>
    </main>
  );
}

export default App;
