# FastAPI benchmark server — run with: uvicorn main:app --port 3002 --no-access-log
import asyncio
from typing import List, Optional

from fastapi import FastAPI
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel

app = FastAPI()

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


class EchoIn(BaseModel):
    name: str
    email: str
    age: int
    tags: List[str]


@app.get("/plaintext", response_class=PlainTextResponse)
async def plaintext():
    return "Hello, World!"


@app.get("/json")
async def json_hello():
    return {"message": "Hello, World!"}


@app.get("/users")
async def users():
    return USERS


@app.get("/items/{item_id}")
async def items(item_id: int, q: Optional[str] = None):
    return {"id": item_id, "q": q}


@app.post("/echo")
async def echo(body: EchoIn):  # pydantic validates the body (invalid -> 422)
    return {"ok": True, "name": body.name, "email": body.email,
            "age": body.age, "tagCount": len(body.tags)}


@app.get("/cpu")
def cpu():  # blocking work -> plain `def`, FastAPI runs it in its threadpool
    return {"result": fib(22)}


@app.get("/io")
async def io():
    await asyncio.sleep(0.05)  # simulated DB / network call
    return {"ok": True}
