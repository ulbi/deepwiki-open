from types import SimpleNamespace

import pytest

from api.chat._stream import AzureChatStreamer, OpenAIChatStreamer


def _responses_sse_events(*deltas: str):
    """Fake OpenAI Responses-API SSE event stream."""
    events = [SimpleNamespace(type="response.created")]
    for d in deltas:
        events.append(
            SimpleNamespace(type="response.output_text.delta", delta=d)
        )
    events.append(SimpleNamespace(type="response.completed"))
    return events


class _FakeClient:
    def __init__(self, events):
        self._events = events
        self.api_kwargs_seen = None

    def convert_inputs_to_api_kwargs(self, input, model_kwargs, model_type):
        self.api_kwargs_seen = {
            "input": input,
            "model_kwargs": model_kwargs,
            "model_type": model_type,
        }
        return self.api_kwargs_seen

    async def acall(self, api_kwargs=None, model_type=None):
        async def _gen():
            for ev in self._events:
                yield ev

        return _gen()


@pytest.fixture(autouse=True)
def fake_api_keys(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("AZURE_OPENAI_API_KEY", "test-key")
    monkeypatch.setenv("AZURE_OPENAI_ENDPOINT", "https://example.openai.azure.com/")
    monkeypatch.setenv("AZURE_OPENAI_VERSION", "2024-06-01")


def _make_streamer(cls, events):
    streamer = cls(
        model="test-model",
        model_config={"temperature": 0.1, "top_p": 0.9},
    )
    streamer.client = _FakeClient(events)
    return streamer


@pytest.mark.unit
@pytest.mark.asyncio
@pytest.mark.parametrize("cls", [OpenAIChatStreamer, AzureChatStreamer])
async def test_respond_stream_yields_output_text_deltas(cls):
    streamer = _make_streamer(cls, _responses_sse_events("Hel", "lo ", "wor", "ld"))

    chunks = [c async for c in streamer.respond_stream("hi")]

    assert chunks == ["Hel", "lo ", "wor", "ld"]
    assert streamer.client.api_kwargs_seen["input"] == "hi"
    assert streamer.client.api_kwargs_seen["model_kwargs"]["stream"] is True


@pytest.mark.unit
@pytest.mark.asyncio
async def test_respond_stream_skips_reasoning_and_lifecycle_events():
    events = [
        SimpleNamespace(type="response.created"),
        SimpleNamespace(
            type="response.reasoning_summary_text.delta", delta="thinking..."
        ),
        SimpleNamespace(type="response.output_text.delta", delta="answer"),
        SimpleNamespace(type="response.completed"),
    ]
    streamer = _make_streamer(OpenAIChatStreamer, events)

    chunks = [c async for c in streamer.respond_stream("hi")]

    assert chunks == ["answer"]


@pytest.mark.unit
@pytest.mark.asyncio
async def test_respond_stream_empty_delta_not_yielded():
    events = [SimpleNamespace(type="response.output_text.delta", delta="")]
    streamer = _make_streamer(OpenAIChatStreamer, events)

    chunks = [c async for c in streamer.respond_stream("hi")]

    assert chunks == []
