import pandas as pd
import pytest

from ml.smoke_pipeline import verify_signals


def test_smoke_requires_both_empirical_plant_checks():
    site = pd.DataFrame([dict(region="full", normalization="raw", balanced_accuracy=1.0,
                              chance=0.2, p_value=0.005, p_holm=0.035)])
    cluster = pd.DataFrame([dict(cluster_column="RNASeqCluster", cramers_v=0.8, p_holm=0.02)])
    verify_signals(site, cluster)
    with pytest.raises(AssertionError, match="site signal"):
        verify_signals(site.assign(balanced_accuracy=0.2), cluster)
    with pytest.raises(AssertionError, match="site signal"):
        verify_signals(site.assign(p_holm=0.07), cluster)
    with pytest.raises(AssertionError, match="site skew"):
        verify_signals(site, cluster.assign(p_holm=1.0))
