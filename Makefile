PYTHON ?= python

.PHONY: test lint index splits quick paper_stage1 paper_stage2 train_final report smoke
test:
	$(PYTHON) -m pytest

lint:
	$(PYTHON) -m ruff check .

index:
	$(PYTHON) -m ml.data_index --root data/raw/kaggle_3m --output-dir results/real/index

splits:
	$(PYTHON) -m ml.plan_splits --data real --strict

quick:
	$(PYTHON) -m ml.run_protocols --preset quick

paper_stage1:
	$(PYTHON) -m ml.run_protocols --preset paper_stage1

paper_stage2:
	$(PYTHON) -m ml.run_protocols --preset paper_stage2

train_final:
	$(PYTHON) -m ml.train_final --data real --model all

report:
	$(PYTHON) -m ml.evaluate --data real

smoke:
	$(PYTHON) -m ml.smoke_pipeline
