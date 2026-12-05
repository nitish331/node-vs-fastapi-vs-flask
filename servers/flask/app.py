# Flask benchmark server — run with: python -m waitress --threads=8 --listen=127.0.0.1:3003 app:app
# (Waitress is the usual production WSGI server on Windows; gunicorn does not run on Windows.)
import time

from flask import Flask, Response, jsonify, request

app = Flask(__name__)

# Same 500-user dataset in every server; serialized on every request.
USERS = [
    {
        "id": i,
        "name": f"User {i}",
        "email": f"user{i}@example.com",
        "age": 18 + (i % 50),
        "active": i % 2 == 0,
        "tags": ["alpha", "beta", "gamma"],
    }
    for i in range(500)
]


def fib(n: int) -> int:
    return n if n < 2 else fib(n - 1) + fib(n - 2)


@app.get("/plaintext")
def plaintext():
    return Response("Hello, World!", mimetype="text/plain")


@app.get("/json")
def json_hello():
    return jsonify(message="Hello, World!")


@app.get("/users")
def users():
    return jsonify(USERS)


@app.get("/items/<int:item_id>")
def items(item_id):
    return jsonify(id=item_id, q=request.args.get("q"))


@app.post("/echo")
def echo():
    body = request.get_json(silent=True) or {}
    name, email, age, tags = (body.get(k) for k in ("name", "email", "age", "tags"))
    if not (isinstance(name, str) and isinstance(email, str)
            and isinstance(age, int) and isinstance(tags, list)):
        return jsonify(error="invalid body"), 422
    return jsonify(ok=True, name=name, email=email, age=age, tagCount=len(tags))


@app.get("/cpu")
def cpu():
    return jsonify(result=fib(22))


@app.get("/io")
def io():
    time.sleep(0.05)  # simulated DB / network call (blocks one worker thread)
    return jsonify(ok=True)
