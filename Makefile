# Sentinel: common tasks. Run `make help`.
PY := "$(CURDIR)/.venv/bin/python"

.PHONY: help setup test test-python test-web test-server fixtures synth train-synth train-nn figures stills scenario build demo relay cert tunnel clean-data

help:
	@grep -E '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  %-12s %s\n", $$1, $$2}'

setup: ## create the Python venv and install web dependencies
	python3 -m venv .venv
	.venv/bin/pip install -q -r python/requirements.txt
	.venv/bin/pip install -q -e python
	cd web && npm install
	cd server && npm install

test: test-python test-web test-server ## run every test suite

test-python: ## Python DSP and model tests
	cd python && $(PY) -m pytest -q

test-web: ## TypeScript tests and type check
	cd web && npx tsc --noEmit && npx vitest run

test-server: ## relay server tests
	cd server && node --test test/*.test.mjs

fixtures: ## regenerate Python->TypeScript parity fixtures
	cd python && $(PY) scripts/export_fixtures.py

synth: ## generate a synthetic training set (about 1 GB, regenerable)
	cd python && $(PY) scripts/synth_dataset.py --out ../data/synthetic --per-class 100

train-synth: synth ## train the bootstrap model on synthetic data
	cd python && $(PY) scripts/train.py --data ../data/synthetic --out ../web/public/model.json --report ../reports/classifier-synthetic.md

build: ## production build of the web app
	cd web && npm run build

train-nn: ## train and compare the neural network (needs `make synth` or real data)
	cd python && $(PY) scripts/train_nn.py --data ../data/synthetic

figures: ## draw the video and report figures (after train-nn)
	cd python && $(PY) scripts/stress_test.py && $(PY) scripts/make_figures.py

stills: ## video cards + real-code cards as 1920x1080 PNGs (NAME=, SCHOOL=, REPO=)
	cd python && $(PY) scripts/make_code_cards.py && $(PY) scripts/render_stills.py --name "$(NAME)" --school "$(SCHOOL)" --repo "$(REPO)"

scenario: build ## simulate a night for the replay demo
	cd python && $(PY) scripts/make_scenario.py --out ../web/dist/samples/scenario.wav

demo: scenario ## build, simulate a night, and start the relay
	node server/index.mjs

relay: build ## start the relay (https if server/certs exists)
	node server/index.mjs

cert: ## self-signed certificate for phones on this Wi-Fi
	./server/make-cert.sh

tunnel: build ## public https link for phones (no certificate warnings)
	./server/tunnel.sh

clean-data: ## delete generated synthetic recordings
	rm -rf data/synthetic
