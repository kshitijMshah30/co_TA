"""Load balancer for several OpenAI-compatible servers (one per GB10 node): least-connections or prefix-cache-aware.

Works at the TCP level, so streaming (SSE) responses pass through untouched and
nothing about the API has to be re-implemented. Each new client connection goes
to the healthy backend with the fewest open connections. Backends are health
checked with GET /health every few seconds (no API key needed) and skipped while down.

    python3 lb.py --listen 0.0.0.0:9000 --backends c000:8000 c001:8000 c002:8000
    python3 lb.py --policy prefix ...     # send each conversation back to the GPU that has its prefix cached

--policy prefix reads the request body and hashes the start of the conversation (the messages up to
and including the first user message: system prompt, lab context, first question), which later
turns only append to. Rendezvous
hashing maps that key to a backend, so every turn of a conversation lands where vLLM already
holds its KV cache, and a backend going down only moves its own conversations. A load guard
falls back to the least-loaded backend when the preferred one has --slack more requests in
flight than the emptiest, so one busy conversation cannot pile up on one GPU.

Standard library only (Python 3.9+). Clients point at http://<lb-host>:9000/v1.
"""
import argparse, asyncio, hashlib, json, time

POLICY = {"name": "leastconn", "key_chars": 0, "slack": 4, "affinity": 0, "fallback": 0}


class Backend:
    def __init__(self, spec):
        self.host, port = spec.rsplit(":", 1)
        self.port = int(port)
        self.open = 0          # connections in flight
        self.total = 0         # connections served
        self.healthy = False

    def __str__(self):
        return "%s:%d" % (self.host, self.port)


async def pipe(reader, writer):
    try:
        while True:
            data = await reader.read(65536)
            if not data:
                break
            writer.write(data)
            await writer.drain()
    except (ConnectionError, asyncio.CancelledError, OSError):
        pass
    finally:
        try:
            writer.close()
        except Exception:
            pass


async def handle(backends, creader, cwriter):
    # Read the request head and force "connection: close" so every request is a
    # fresh connection. Otherwise clients keep sockets alive and stick to one
    # backend, and balancing would be per client instead of per request.
    try:
        head = await asyncio.wait_for(creader.readuntil(b"\r\n\r\n"), 30)
    except Exception:
        cwriter.close()
        return
    lines = [l for l in head.split(b"\r\n") if not l.lower().startswith(b"connection:")]
    lines.insert(1, b"connection: close")
    head = b"\r\n".join(lines)
    live = [b for b in backends if b.healthy]
    if not live:
        cwriter.write(b"HTTP/1.1 503 Service Unavailable\r\ncontent-length: 19\r\n\r\nno healthy backends")
        await cwriter.drain()
        cwriter.close()
        return
    body = b""
    b = None
    if POLICY["name"] == "prefix":
        n = next((int(l.split(b":", 1)[1]) for l in lines if l.lower().startswith(b"content-length:")), 0)
        if n:
            try:
                body = await asyncio.wait_for(creader.readexactly(n), 30)
                b = prefix_choice(live, body)
            except Exception:
                b = None
    if b is None:
        b = min(live, key=lambda x: (x.open, x.total))
    b.open += 1
    b.total += 1
    try:
        breader, bwriter = await asyncio.open_connection(b.host, b.port)
    except OSError:
        b.open -= 1
        b.healthy = False
        cwriter.close()
        return
    try:
        bwriter.write(head + body)
        await bwriter.drain()
        # Tag the response with the backend that served it (x-backend), so a demo
        # can show which GPU answered. The request body keeps flowing meanwhile.
        up = asyncio.ensure_future(pipe(creader, bwriter))
        try:
            rhead = await breader.readuntil(b"\r\n\r\n")
            i = rhead.index(b"\r\n")
            cwriter.write(rhead[:i + 2] + b"x-backend: " + b.host.encode() + b"\r\n" + rhead[i + 2:])
            await cwriter.drain()
        except asyncio.IncompleteReadError as e:
            cwriter.write(e.partial)
        except (asyncio.LimitOverrunError, ConnectionError, OSError):
            pass
        await asyncio.gather(up, pipe(breader, cwriter))
    finally:
        b.open -= 1


def prefix_choice(live, body):
    """Rendezvous-hash the conversation's stable prefix onto a backend, unless that backend is overloaded."""
    try:
        msgs = json.loads(body).get("messages") or []
        # the stable start of a conversation: everything up to and including the first user message,
        # which later turns only append to
        first = next((i for i, m in enumerate(msgs) if m.get("role") == "user"), len(msgs) - 1)
        text = "".join(m["content"] if isinstance(m.get("content"), str) else json.dumps(m.get("content")) for m in msgs[:first + 1])
    except Exception:
        return None
    key = (text[:POLICY["key_chars"]] if POLICY["key_chars"] else text).encode()
    pick = max(live, key=lambda x: hashlib.sha1(key + str(x).encode()).digest())
    if pick.open > min(x.open for x in live) + POLICY["slack"]:
        POLICY["fallback"] += 1
        return min(live, key=lambda x: (x.open, x.total))
    POLICY["affinity"] += 1
    return pick


async def health(backends, every):
    while True:
        for b in backends:
            ok = False
            try:
                r, w = await asyncio.wait_for(asyncio.open_connection(b.host, b.port), 3)
                w.write(("GET /health HTTP/1.1\r\nhost: %s\r\nconnection: close\r\n\r\n" % b.host).encode())
                await w.drain()
                line = await asyncio.wait_for(r.readline(), 5)
                ok = b" 200 " in line
                w.close()
            except Exception:
                ok = False
            if ok != b.healthy:
                print("[lb] %s is now %s" % (b, "healthy" if ok else "DOWN"), flush=True)
            b.healthy = ok
        await asyncio.sleep(every)


async def stats(backends, every):
    while True:
        await asyncio.sleep(every)
        print("[lb] %d " % time.time() + " | ".join(
            "%s open=%d total=%d%s" % (b, b.open, b.total, "" if b.healthy else " DOWN")
            for b in backends) + (" | prefix affinity=%d fallback=%d" % (POLICY["affinity"], POLICY["fallback"]) if POLICY["name"] == "prefix" else ""), flush=True)


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--listen", default="0.0.0.0:9000")
    ap.add_argument("--backends", nargs="+", required=True)
    ap.add_argument("--health-every", type=float, default=3)
    ap.add_argument("--stats-every", type=float, default=10)
    ap.add_argument("--policy", choices=["leastconn", "prefix"], default="leastconn")
    ap.add_argument("--key-chars", type=int, default=0, help="prefix policy: cap on the characters of the conversation start that form the routing key (0 = all of it; a short cap makes every conversation that shares a long system prompt or manual look the same)")
    ap.add_argument("--slack", type=int, default=4, help="prefix policy: max extra in-flight requests on the preferred backend")
    a = ap.parse_args()
    POLICY.update(name=a.policy, key_chars=a.key_chars, slack=a.slack)
    backends = [Backend(s) for s in a.backends]
    host, port = a.listen.rsplit(":", 1)
    server = await asyncio.start_server(lambda r, w: handle(backends, r, w), host, int(port), backlog=1024)
    print("[lb] listening on %s -> %s (policy %s)" % (a.listen, ", ".join(map(str, backends)), a.policy), flush=True)
    asyncio.ensure_future(health(backends, a.health_every))
    asyncio.ensure_future(stats(backends, a.stats_every))
    async with server:
        await server.serve_forever()

asyncio.run(main())
