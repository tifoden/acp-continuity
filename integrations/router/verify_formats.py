# /// script
# requires-python = ">=3.13"
# dependencies = ["anthropic==2.22.0", "openai==3.73.0", "google-genai==3.11.1"]
# ///
"""Exercise installed SDK serializers without sending a request to a model."""
import json
import subprocess
from pathlib import Path

import anthropic
import openai
import httpx2 as httpx
from google.genai import types

samples = []
schema = {"type": "object", "properties": {}}
name = "find_document"
secret = "LOCAL_DESCRIPTION_ONLY"


def capture(request):
    assert request.url.host == "offline.invalid"
    samples.append(json.loads(request.content)["tools"])
    return httpx.Response(200, json={})


with httpx.Client(transport=httpx.MockTransport(capture)) as client:
    options = dict(api_key="unused", http_client=client, base_url="https://offline.invalid", max_retries=0)
    oa = openai.OpenAI(**options)
    cl = anthropic.Anthropic(**options)
    common = dict(name=name, description=secret)
    messages = [{"role": "user", "content": "fixture"}]
    fn = dict(type="function", parameters=schema, **common)
    oa.responses.create(model="fixture", input="fixture", tools=[fn])
    oa.chat.completions.create(model="fixture", messages=messages, tools=[
        dict(type="function", function=dict(parameters=schema, **common))])
    cl.messages.create(model="fixture", max_tokens=1, messages=messages,
                       tools=[dict(input_schema=schema, **common)])

gemini = types.Tool(function_declarations=[types.FunctionDeclaration(parameters=schema, **common)])
samples.append([gemini.model_dump(mode="json", by_alias=True, exclude_none=True)])
assert len(samples) == 4
code = """
import {definitions} from "./self-report.mjs";
import {readFileSync} from "node:fs";
const lists=JSON.parse(readFileSync(0,'utf8'));
console.log(JSON.stringify(lists.map(tools=>definitions([{connector:'docs',tools}]))));
"""
result = subprocess.run(["node", "--input-type=module", "-e", code], text=True,
                        input=json.dumps(samples), cwd=Path(__file__).parent,
                        capture_output=True, check=True)
assert json.loads(result.stdout) == [[dict(connector="docs", action=name,
                                           state="available", effect="unknown")]] * 4
print("PASS  OpenAI Responses / Chat Completions, Anthropic Messages, Google Gen AI Tool (offline)")
