"""E2E: OpenAIChatStreamer against the real adalflow 1.1.x OpenAIClient.

Runs a local SSE server speaking the actual Responses-API wire format and
exercises the full path:

  streamer.respond_stream -> client.convert_inputs_to_api_kwargs ->
  acall -> openai SDK responses.create(stream=True) -> SSE download ->
  ResponseStreamEvent parsing -> delta filtering

Everything except the HTTP server is the real adalflow/openai stack.
"""

import inspect
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from api.chat._stream import OpenAIChatStreamer


def _routes_through_responses_api() -> bool:
    try:
        from adalflow.components.model_client.openai_client import OpenAIClient
        from openai.types.responses import Response  # noqa: F401 — exists in adalflow >= 1.1 stacks only
    except Exception:
        return False
    return "responses.create" in inspect.getsource(OpenAIClient.acall)


pytestmark = pytest.mark.skipif(
    not _routes_through_responses_api(),
    reason="installed adalflow does not route LLM calls through the Responses API",
)


DELTA_TEXTS = ["Hel", "lo ", "wor", "ld"]


def _sse(event_type: str, **payload) -> bytes:
    data = {"type": event_type, **payload}
    return (
        f"event: {event_type}\n".encode()
        + f"data: {json.dumps(data)}\n\n".encode()
    )


class _ResponsesHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if not self.path.endswith("/responses"):
            self.send_response(404)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()

        seq = 0

        def chunk(b: bytes):
            self.wfile.write(f"{len(b):x}\r\n".encode() + b + b"\r\n")
            self.wfile.flush()

        chunk(_sse("response.created", sequence_number=seq))
        for d in DELTA_TEXTS:
            seq += 1
            chunk(
                _sse(
                    "response.output_text.delta",
                    sequence_number=seq,
                    delta=d,
                    item_id="msg_1",
                    output_index=0,
                    content_index=0,
                )
            )
        seq += 1
        chunk(
            _sse(
                "response.reasoning_summary_text.delta",
                sequence_number=seq,
                delta="thinking...",
                item_id="rs_1",
                output_index=0,
                summary_index=0,
            )
        )
        seq += 1
        chunk(_sse("response.completed", sequence_number=seq))
        self.wfile.write(b"0\r\n\r\n")  # terminate chunked body

    def log_message(self, *args):
        pass


@pytest.fixture
def sse_server():
    server = ThreadingHTTPServer(("127.0.0.1", 0), _ResponsesHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}/v1/"
    server.shutdown()


@pytest.mark.integration
@pytest.mark.asyncio
async def test_real_adalflow_stream_end_to_end(sse_server, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    from api.clients import OpenAIClient

    client = OpenAIClient(base_url=sse_server)
    streamer = OpenAIChatStreamer(
        model="gpt-4o-mini",
        model_config={"temperature": 0.7},
    )
    streamer.client = client

    chunks = [c async for c in streamer.respond_stream("Tell me a word")]

    assert chunks == DELTA_TEXTS


@pytest.mark.integration
@pytest.mark.asyncio
async def test_real_adalflow_non_deltas_filtered(sse_server, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")

    from api.clients import OpenAIClient

    client = OpenAIClient(base_url=sse_server)
    streamer = OpenAIChatStreamer(
        model="gpt-4o-mini",
        model_config={"temperature": 0.7},
    )
    streamer.client = client

    chunks = [c async for c in streamer.respond_stream("hi")]

    assert "thinking..." not in chunks
