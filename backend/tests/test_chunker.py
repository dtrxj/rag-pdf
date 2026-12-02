"""切分模块单元测试。"""

from app.services.chunker import _split_long, chunk_text, estimate_tokens


def test_estimate_tokens_counts_cjk_and_words():
    # 2 个汉字 + 1 个英文单词
    assert estimate_tokens("你好 world") == 3


def test_chunk_text_short_text_single_chunk():
    drafts = chunk_text(
        "这是一段测试文本。", page_number=1, chunk_size=100, overlap=10
    )
    assert len(drafts) == 1
    assert drafts[0].page_number == 1


def test_chunk_text_respects_chunk_size():
    text = "段落一" * 100  # 300 字符，单段超长
    drafts = chunk_text(text, page_number=1, chunk_size=50, overlap=10)
    assert len(drafts) > 1
    assert all(len(d.content) <= 50 for d in drafts)


def test_split_long_has_overlap():
    text = "a" * 100
    pieces = _split_long(text, chunk_size=30, overlap=10)
    assert all(len(p) <= 30 for p in pieces)
    # 相邻块之间存在 overlap
    assert pieces[0][-10:] == pieces[1][:10]
