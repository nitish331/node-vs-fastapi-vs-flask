// Node.js (Express) benchmark server — single process, no logging.
const express = require("express");

const PORT = Number(process.env.PORT || 3001);
const app = express();
app.disable("x-powered-by");
app.disable("etag");
app.use(express.json());

// Same 500-user dataset in every server; serialized on every request.
const USERS = Array.from({ length: 500 }, (_, i) => ({
  id: i,
  name: `User ${i}`,
  email: `user${i}@example.com`,
  age: 18 + (i % 50),
  active: i % 2 === 0,
  tags: ["alpha", "beta", "gamma"],
}));

const fib = (n) => (n < 2 ? n : fib(n - 1) + fib(n - 2));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

app.get("/plaintext", (req, res) => res.type("text/plain").send("Hello, World!"));
app.get("/json", (req, res) => res.json({ message: "Hello, World!" }));
app.get("/users", (req, res) => res.json(USERS));
app.get("/items/:id", (req, res) =>
  res.json({ id: Number(req.params.id), q: req.query.q ?? null })
);
app.post("/echo", (req, res) => {
  const { name, email, age, tags } = req.body || {};
  if (typeof name !== "string" || typeof email !== "string" ||
      !Number.isInteger(age) || !Array.isArray(tags)) {
    return res.status(422).json({ error: "invalid body" });
  }
  res.json({ ok: true, name, email, age, tagCount: tags.length });
});
app.get("/cpu", (req, res) => res.json({ result: fib(22) }));
app.get("/io", async (req, res) => {
  await sleep(50); // simulated DB / network call
  res.json({ ok: true });
});

app.listen(PORT, "127.0.0.1", () => console.log(`node listening on ${PORT}`));
