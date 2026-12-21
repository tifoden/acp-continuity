.PHONY: test interop typescript check lab matrix pilot adoption spec-only connect-check bridge-check
export PYTHONDONTWRITEBYTECODE=1
export PYTHONPATH=src
PYTHON ?= python3
UV := uv run --no-project --python 3.13

test:
	$(PYTHON) -B -m unittest discover -s tests
	$(PYTHON) -B examples/answer.py
	$(PYTHON) -B examples/handoff.py

interop:
	$(UV) --with jsonschema==4.25.1 python -B spec/test_conformance.py
	$(UV) --with jsonschema==4.25.1 python -B spec/conformance.py --reference --check-charset
	$(UV) --with openapi-spec-validator==0.8.5 openapi-spec-validator spec/openapi.json
	$(UV) --with a2a-sdk==1.4.1 python -B integrations/a2a/check.py
	$(UV) --with mcp==2.3.0 python -B integrations/mcp/test_bridge.py
	$(UV) --with mcp==1.30.0 python -B integrations/mcp/legacy_host.py

typescript:
	cd sdk/typescript && npm ci && npm test && npm run test:interop

matrix: typescript
	$(PYTHON) -B spec/home/check.py
	$(PYTHON) -B spec/home/check.py --driver typescript
	$(UV) --with jsonschema==4.25.1 python -B spec/matrix.py

bridge-check:
	$(UV) --with mcp==2.3.0 python -B examples/bridge/actions_check.py
	$(UV) --with mcp==2.3.0 --with a2a-sdk==1.4.1 --with uvicorn python -B examples/bridge/check.py

connect-check: bridge-check
	node --test integrations/router/*.test.mjs
	$(UV) --with mcp==1.30.0 python -B integrations/router/verify.py
	$(UV) --with mcp==2.3.0 python -B integrations/router/verify.py
	$(UV) --with mcp==2.3.0 --with certifi==2026.11.20 python -B -m unittest discover -s integrations/connect -p 'test_*.py'
	$(UV) --with mcp==2.3.0 python -B integrations/connect/pilot.py

pilot: connect-check
	$(UV) --with mcp==2.3.0 python -B integrations/consult/test_consult.py
	$(UV) --with mcp==2.3.0 python -B integrations/http/pilot.py

adoption:
	$(PYTHON) -B registry/manage.py --check
	$(PYTHON) -B registry/test_registry.py
	$(PYTHON) -B proposals/check.py
	$(PYTHON) -B proposals/test_check.py
	$(UV) --with-requirements integrations/oauth/requirements.txt python -B integrations/oauth/test_oauth.py

spec-only:
	cd sdk/typescript && npm ci --ignore-scripts && npm run build
	cd experiments/spec-only/provider && go test -race -trimpath ./...
	$(UV) --with jsonschema==4.25.1 python -B experiments/spec-only/run.py

check: test interop matrix pilot adoption

lab:
	$(PYTHON) -B examples/lab/server.py --open

.PHONY: extensions
extensions:
	cd experiments/extensions && npm ci --ignore-scripts && \
		$(UV) --with-requirements requirements.txt python -B verify.py && \
		$(UV) --with-requirements requirements.txt node interop.mjs

.PHONY: signed-check
signed-check:
	cmp spec/extensions/schema.json src/acp_continuity/extensions.schema.json
	npm ci --ignore-scripts --prefix sdk/typescript
	npm run build --prefix sdk/typescript
	npm ci --ignore-scripts --prefix integrations/router/local
	cmp sdk/typescript/dist/journal.js integrations/router/local/journal.js
	cmp site/engine/signed.js integrations/router/local/signed.js
	cd experiments/extensions && ACP_TEST_ROUTER="$(CURDIR)/integrations/router/local/router.mjs" PYTHONPATH=../../src $(UV) --with-requirements requirements.txt node sdk.mjs
