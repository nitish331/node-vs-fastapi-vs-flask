// Benchmark runner: starts each server alone, load-tests every scenario with autocannon,
// writes results/results.json and regenerates report.html.
//   node bench/run.js            full run (~12 min)
//   node bench/run.js --quick    short smoke run
const { spawn, execSync } = require("child_process");
const path = require("path");
const fs = require("fs");
const os = require("os");
const autocannon = require("autocannon");

const ROOT = path.resolve(__dirname, "..");
const PY = path.join(ROOT, ".venv", "Scripts", "python.exe");
const QUICK = process.argv.includes("--quick");

const DURATION = QUICK ? 2 : 7;        // seconds per measured run
const ROUNDS = QUICK ? 1 : 3;          // measured runs per server per scenario (median reported)
const WARMUP = QUICK ? 1 : 3;          // seconds of discarded warm-up per server per scenario
const CONNECTIONS = 50;                // concurrent connections for the scenario runs
const SWEEP = QUICK ? [1, 50] : [1, 10, 50, 100, 200];
const SWEEP_DURATION = QUICK ? 2 : 5;
const SWEEP_ROUNDS = QUICK ? 1 : 2;

const SERVERS = [
  { key: "node", name: "Node.js", stack: "Express 5 · 1 process", port: 3001,
    cmd: process.execPath, args: ["server.js"], cwd: path.join(ROOT, "servers", "node") },
  { key: "fastapi", name: "FastAPI", stack: "Uvicorn · 1 worker", port: 3002,
    cmd: PY, args: ["-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "3002",
      "--no-access-log", "--log-level", "warning"], cwd: path.join(ROOT, "servers", "fastapi") },
  { key: "flask", name: "Flask", stack: "Waitress · 1 process, 8 threads", port: 3003,
    cmd: PY, args: ["-m", "waitress", "--threads=8", "--listen=127.0.0.1:3003", "app:app"],
    cwd: path.join(ROOT, "servers", "flask") },
];

const ECHO_BODY = JSON.stringify({ name: "Alice", email: "alice@example.com", age: 30,
  tags: ["alpha", "beta", "gamma"] });

const SCENARIOS = [
  { key: "plaintext", title: "Plain text", path: "/plaintext",
    what: "Returns the string \"Hello, World!\". Measures raw framework overhead." },
  { key: "json", title: "Small JSON", path: "/json",
    what: "Serializes a one-field JSON object. The most common API response." },
  { key: "users", title: "Large JSON (500 rows)", path: "/users",
    what: "Serializes a list of 500 user objects (~50 KB) on every request." },
  { key: "params", title: "Path + query params", path: "/items/42?q=hello",
    what: "Routes /items/{id}, converts id to int, reads a query string." },
  { key: "post", title: "POST JSON + validation", path: "/echo", method: "POST", body: ECHO_BODY,
    what: "Parses a JSON request body, validates field types, returns a summary." },
  { key: "cpu", title: "CPU-bound work", path: "/cpu",
    what: "Computes recursive fibonacci(22) (~28k calls) per request." },
  { key: "io", title: "I/O wait (50 ms)", path: "/io",
    what: "Waits 50 ms, like a database or upstream API call, then responds." },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function pidOnPort(port) {
  const out = execSync("netstat -ano -p tcp", { encoding: "utf8" });
  for (const line of out.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[1] === `127.0.0.1:${port}` && p[3] === "LISTENING") return Number(p[4]);
  }
  return null;
}

function memMB(pid) {
  try {
    const out = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, { encoding: "utf8" });
    const m = out.match(/"([\d,.]+) K"/);
    return m ? Math.round(Number(m[1].replace(/[,.]/g, "")) / 1024) : null;
  } catch { return null; }
}

async function waitReady(port) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/plaintext`);
      if (r.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`server on ${port} did not start`);
}

async function sanityCheck(server) {
  for (const s of SCENARIOS) {
    const r = await fetch(`http://127.0.0.1:${server.port}${s.path}`, {
      method: s.method || "GET",
      headers: s.body ? { "content-type": "application/json" } : undefined,
      body: s.body,
    });
    const text = await r.text();
    if (r.status !== 200) throw new Error(`${server.name} ${s.path} -> ${r.status}: ${text.slice(0, 200)}`);
    if (s.key === "users" && JSON.parse(text).length !== 500) throw new Error("users length mismatch");
  }
}

function load(port, s, connections, duration) {
  return autocannon({
    url: `http://127.0.0.1:${port}${s.path}`,
    method: s.method || "GET",
    headers: s.body ? { "content-type": "application/json" } : undefined,
    body: s.body,
    connections,
    duration,
    timeout: 20,
  });
}

const summarize = (r) => ({
  rps: Math.round(r.requests.average),
  total: r.requests.total,
  latAvg: +r.latency.average.toFixed(2),
  p50: r.latency.p50,
  p90: r.latency.p90,
  p99: r.latency.p99,
  max: r.latency.max,
  mbPerSec: +(r.throughput.average / 1048576).toFixed(2),
  errors: r.errors,
  timeouts: r.timeouts,
  non2xx: r.non2xx,
});

function killTree(pid) {
  try { execSync(`taskkill /PID ${pid} /T /F`, { stdio: "ignore" }); } catch {}
}

// Median run (by req/s) of several rounds; keeps every round's req/s so spread is visible.
function medianRun(runs) {
  const sorted = [...runs].sort((a, b) => a.rps - b.rps);
  const mid = sorted[Math.floor(sorted.length / 2)];
  return { ...mid, rounds: runs.map((r) => r.rps),
    errors: runs.reduce((a, r) => a + r.errors, 0), timeouts: runs.reduce((a, r) => a + r.timeouts, 0),
    non2xx: runs.reduce((a, r) => a + r.non2xx, 0) };
}

// All servers stay up (idle ones use ~0 CPU). Each scenario is run in ROUNDS rounds, rotating the
// server order every round, so laptop thermals / background noise hit every server equally.
async function benchAll() {
  const children = [];
  const results = {};
  try {
    for (const server of SERVERS) {
      log(`starting ${server.name}`);
      const child = spawn(server.cmd, server.args, { cwd: server.cwd, stdio: ["ignore", "ignore", "pipe"] });
      child.stderr.on("data", (d) => (server.stderr = (server.stderr || "") + d));
      children.push(child);
      await waitReady(server.port);
      await sanityCheck(server);
      server.pid = pidOnPort(server.port);
    }
    await sleep(2000);
    for (const server of SERVERS)
      results[server.key] = { memIdle: memMB(server.pid), memAfter: [], scenarios: {}, sweep: [] };

    const rotate = (r) => SERVERS.map((_, i) => SERVERS[(i + r) % SERVERS.length]);
    for (const s of SCENARIOS) {
      const runs = Object.fromEntries(SERVERS.map((sv) => [sv.key, []]));
      for (const server of SERVERS) await load(server.port, s, CONNECTIONS, WARMUP);
      for (let r = 0; r < ROUNDS; r++)
        for (const server of rotate(r)) runs[server.key].push(summarize(await load(server.port, s, CONNECTIONS, DURATION)));
      for (const server of SERVERS) {
        const res = medianRun(runs[server.key]);
        res.mem = memMB(server.pid);
        results[server.key].memAfter.push(res.mem);
        results[server.key].scenarios[s.key] = res;
        log(`  ${server.name.padEnd(8)} ${s.title.padEnd(24)} ${String(res.rps).padStart(6)} req/s (rounds ${res.rounds.join(", ")})  p50 ${res.p50} ms  p99 ${res.p99} ms  failed ${res.errors + res.timeouts + res.non2xx}`);
      }
    }

    const jsonScenario = SCENARIOS.find((s) => s.key === "json");
    for (const c of SWEEP) {
      const runs = Object.fromEntries(SERVERS.map((sv) => [sv.key, []]));
      for (let r = 0; r < SWEEP_ROUNDS; r++)
        for (const server of rotate(r)) runs[server.key].push(summarize(await load(server.port, jsonScenario, c, SWEEP_DURATION)));
      for (const server of SERVERS) {
        const res = medianRun(runs[server.key]);
        results[server.key].sweep.push({ connections: c, ...res });
        log(`  ${server.name.padEnd(8)} sweep c=${String(c).padEnd(4)} ${res.rps} req/s  p99 ${res.p99} ms`);
      }
    }
    for (const server of SERVERS) {
      const x = results[server.key];
      x.memPeak = Math.max(...x.memAfter.filter(Number.isFinite));
      delete x.memAfter;
    }
    return results;
  } catch (e) {
    throw new Error(`${e.message}\n${SERVERS.map((s) => s.stderr || "").join("\n")}`);
  } finally {
    for (const c of children) killTree(c.pid);
  }
}

function pyVersions() {
  const code = "import sys, importlib.metadata as m; print(sys.version.split()[0]); " +
    "print(' '.join(p + '=' + m.version(p) for p in ['fastapi','uvicorn','pydantic','flask','waitress']))";
  const [py, pkgs] = execSync(`"${PY}" -c "${code}"`, { encoding: "utf8" }).trim().split(/\r?\n/);
  return { python: py, ...Object.fromEntries(pkgs.split(" ").map((kv) => kv.split("="))) };
}

(async () => {
  const meta = {
    date: new Date().toISOString(),
    quick: QUICK,
    cpu: os.cpus()[0].model.trim(),
    logicalCores: os.cpus().length,
    ramGB: +(os.totalmem() / 1073741824).toFixed(1),
    os: `${os.type()} ${os.release()}`,
    durationSec: DURATION, warmupSec: WARMUP, rounds: ROUNDS, connections: CONNECTIONS,
    sweep: SWEEP, sweepDurationSec: SWEEP_DURATION, sweepRounds: SWEEP_ROUNDS,
    versions: { node: process.version.slice(1), express: require("express/package.json").version,
      autocannon: require("autocannon/package.json").version, ...pyVersions() },
  };
  const results = await benchAll();

  const out = {
    meta,
    servers: SERVERS.map(({ key, name, stack, port }) => ({ key, name, stack, port })),
    scenarios: SCENARIOS.map(({ key, title, path: p, method, what }) => ({ key, title, path: p, method: method || "GET", what })),
    results,
  };
  fs.mkdirSync(path.join(ROOT, "results"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "results", "results.json"), JSON.stringify(out, null, 2));
  log("wrote results/results.json");
  require("./report.js");
})().catch((e) => { console.error(e); process.exit(1); });
