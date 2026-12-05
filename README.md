# Node.js vs FastAPI vs Flask: which backend is faster?

Everyone says FastAPI is "very fast", so I built the **same 7 API endpoints** in Node.js (Express), FastAPI and Flask and load-tested all three on my laptop.

**Result: Node.js won all 7 tests.** FastAPI was clearly the fastest of the two Python frameworks, beating Flask in 6 of 7 tests.

![Results table](docs/results-table.png)

> 📊 **Full interactive report:** [`report.html`](report.html). Clone or download the repo and open it in a browser. It has per-test charts, a latency toggle, a concurrency sweep and memory use.

## Results

Requests per second at 50 concurrent connections, median of 3 runs (higher is better). Latency shown as median / p99.

| Test | Node.js | FastAPI | Flask | Winner |
|---|---:|---:|---:|---|
| Plain text | **2,743** <br><sub>15 / 51 ms</sub> | 2,525 <br><sub>18 / 37 ms</sub> | 892 <br><sub>53 / 120 ms</sub> | Node.js, 9% ahead of FastAPI |
| Small JSON | **2,886** <br><sub>15 / 44 ms</sub> | 2,052 <br><sub>21 / 41 ms</sub> | 856 <br><sub>53 / 113 ms</sub> | Node.js, 41% ahead of FastAPI |
| Large JSON (500 rows) | **514** <br><sub>93 / 329 ms</sub> | 29 <br><sub>1,460 / 1,617 ms</sub> | 211 <br><sub>215 / 512 ms</sub> | Node.js, 2.4× Flask |
| Path + query params | **2,282** <br><sub>19 / 78 ms</sub> | 1,323 <br><sub>34 / 75 ms</sub> | 762 <br><sub>60 / 157 ms</sub> | Node.js, 72% ahead of FastAPI |
| POST JSON + validation | **664** <br><sub>74 / 143 ms</sub> | 622 <br><sub>71 / 177 ms</sub> | 492 <br><sub>80 / 279 ms</sub> | Node.js, 7% ahead of FastAPI |
| CPU-bound work | **405** <br><sub>80 / 704 ms</sub> | 57 <br><sub>758 / 1,193 ms</sub> | 50 <br><sub>916 / 2,110 ms</sub> | Node.js, 7.1× FastAPI |
| I/O wait (50 ms) | **638** <br><sub>74 / 193 ms</sub> | 515 <br><sub>94 / 191 ms</sub> | 145 <br><sub>336 / 427 ms</sub> | Node.js, 24% ahead of FastAPI |

**Memory (working set):** Flask used the least: 39 MB idle and 39 MB at most under load. FastAPI used 49 MB idle and 57 MB at most. Node.js used 46 MB idle and 113 MB at most.

0 failed requests across every test and server.

## Why the results look like this

- **Simple responses:** Node.js and FastAPI are both async, event-loop servers, so they stay close. Flask runs on threads under Python's GIL, which adds per-request cost.
- **Large JSON is FastAPI's weak spot.** When an endpoint returns a plain Python list, FastAPI walks every object through `jsonable_encoder` before serializing it. Returning `JSONResponse(USERS)` or using `ORJSONResponse` skips that step. This test keeps the default code most people write.
- **CPU-bound work:** V8 compiles JavaScript to machine code. CPython interprets bytecode and the GIL lets only one thread compute at a time, so both Python servers fall about 7× behind. The usual Python fix is multiple worker processes.
- **I/O wait:** this test shows the concurrency model. Node.js and FastAPI hold all 50 waiting requests on one event loop. Flask can only wait on 8 at once (one per thread), so it's capped at about 8 ÷ 0.05 s ≈ 160 req/s.
- **So why do people pick FastAPI?** The "fast" is relative to Python. It's the fastest mainstream Python framework, and Python is where AI/ML models live. You also get Pydantic validation and automatic API docs at `/docs` for free.

## Test setup

| Stack | Server | Port | Code |
|---|---|---|---|
| Node.js 22.14 | Express 5.3, 1 process | 3001 | [`servers/node/server.js`](servers/node/server.js) |
| FastAPI 0.165 | Uvicorn 0.55 (httptools), 1 worker | 3002 | [`servers/fastapi/main.py`](servers/fastapi/main.py) |
| Flask 3.1 | Waitress 3.0, 8 threads | 3003 | [`servers/flask/app.py`](servers/flask/app.py) |

| Test | Endpoint | What it measures |
|---|---|---|
| Plain text | `GET /plaintext` | raw framework overhead |
| Small JSON | `GET /json` | typical tiny API response |
| Large JSON | `GET /users` | serializing 500 objects (~50 KB) |
| Path + query params | `GET /items/42?q=hello` | routing + param parsing |
| POST JSON + validation | `POST /echo` | body parsing + type validation |
| CPU-bound work | `GET /cpu` | recursive fibonacci(22) per request |
| I/O wait | `GET /io` | 50 ms simulated DB/API call |

There is also a concurrency sweep on `/json` at 1, 10, 50, 100 and 200 connections. It's shown in `report.html`.

**Method:**
- **Load generator:** [autocannon](https://github.com/mcollina/autocannon) 9.0, using HTTP/1.1 keep-alive on 127.0.0.1.
- **Correctness check:** every endpoint was confirmed to return a correct 200 response before load started.
- **Servers:** all three stayed up for the whole run, but only one was under load at a time.
- **Runs:** each test ran for 7 s, 3 times per server, after a 3 s warm-up. Server order rotated every round so laptop heat and background activity affected all three equally. The median run is reported.

**Machine:** Intel Core i5-10210U (4 cores / 8 threads), 7.8 GB RAM, Windows 11, Python 3.12.4.

### Limits of this test

- **The load generator shares the CPU with the server**, and Windows loopback is slower than Linux. Compare the **ratios**, not the absolute numbers.
- **Every server runs as a single process.** That's a fair comparison but not how you'd deploy at scale: Node cluster mode or multiple Uvicorn or Gunicorn workers would raise every number.
- **The 50 ms I/O test stands in for a database call.** A real database driver adds its own cost.

## Run it yourself

Requires Node.js 18+ and Python 3.10+.

```bash
# Node dependencies (Express + autocannon)
npm install

# Python dependencies in a virtual environment
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt      # Windows
# .venv/bin/python -m pip install -r requirements.txt       # macOS / Linux

npm run bench          # full run, ~12 min -> results/results.json + report.html
npm run bench:quick    # ~2 min smoke run
npm run report         # rebuild report.html from existing results
```

> On macOS/Linux, change `PY` in `bench/run.js` to `.venv/bin/python`. On Windows the netstat/tasklist memory readings work as-is.

Close other heavy apps and keep the laptop plugged in while it runs.

## Project layout

```
servers/node/server.js     Express server
servers/fastapi/main.py    FastAPI app
servers/flask/app.py       Flask app
bench/run.js               load-test runner (autocannon)
bench/report.js            builds report.html from results
bench/template.html        report page template (no external dependencies)
results/results.json       raw results of the latest run
report.html                generated interactive report
```

## Next up

- **Rust** (Actix-web or Axum) on port 3004: add it to `SERVERS` in `bench/run.js` and a `--s-rust` colour in `bench/template.html`.
- **Tuned FastAPI:** `ORJSONResponse` + 4 Uvicorn workers, to see how close it gets to Node.js.

## License

MIT
