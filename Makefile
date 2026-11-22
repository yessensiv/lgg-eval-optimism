PYTHON ?= python

.PHONY: test lint index splits
test:
	$(PYTHON) -m pytest

lint:
	$(PYTHON) -m ruff check .

index:
	$(PYTHON) -m ml.data_index --root data/raw/kaggle_3m --output-dir results/real/index

splits:
	$(PYTHON) -m ml.plan_splits --data real --strict
