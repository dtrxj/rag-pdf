"""检索引擎单元测试：RRF 融合与分词。

说明：相关性阈值判断位于 Retriever.retrieve 中，依赖数据库与 embedding，
在测试库做集成验证；此处先覆盖纯函数逻辑。
"""

import uuid

from app.services.retriever import _tokenize, rrf_fusion


def test_tokenize_splits_cjk_and_words():
    tokens = _tokenize("合同第3条")
    assert "合" in tokens
    assert "同" in tokens
    assert "3" in tokens


def test_rrf_fusion_combines_rankings():
    a = uuid.uuid4()
    b = uuid.uuid4()
    # a 在两路均出现，得分应高于 b
    scores = rrf_fusion([[a, b], [a]], k=60)
    assert scores[a] > scores[b]


def test_rrf_fusion_empty_rankings():
    assert rrf_fusion([], k=60) == {}
