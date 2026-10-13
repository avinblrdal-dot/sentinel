import numpy as np
import pytest

from sentinel import load_config


@pytest.fixture(scope="session")
def cfg():
    return load_config()


@pytest.fixture(scope="session")
def d(cfg):
    return cfg.derive(48000.0)


@pytest.fixture
def rng():
    return np.random.default_rng(1234)
