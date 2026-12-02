"""切分模块：按页 + 段落切分 chunk，含 overlap 与 token 计数。"""

import re
from dataclasses import dataclass

_CJK_RE = re.compile(r"[一-鿿]")
_WORD_RE = re.compile(r"[A-Za-z0-9]+")


@dataclass
class ChunkDraft:
    """切分后的分片草稿（尚未入库）。"""

    page_number: int
    content: str
    token_count: int


def estimate_tokens(text: str) -> int:
    """粗略估算 token 数：CJK 字符逐个计 1，英文/数字单词逐个计 1。

    说明：为避免引入额外分词依赖，此处为近似值，仅用于记录 token_count。
    """
    cjk = len(_CJK_RE.findall(text))
    words = len(_WORD_RE.findall(text))
    return cjk + words


def _split_paragraphs(text: str) -> list[str]:
    """按空行 / 换行切分为段落，过滤空段。"""
    parts = re.split(r"\n\s*\n|\r\n\s*\r\n", text)
    return [p.strip() for p in parts if p.strip()]


def _split_long(text: str, chunk_size: int, overlap: int) -> list[str]:
    """将超长段落按 chunk_size 二次切分，保留 overlap 重叠。"""
    if len(text) <= chunk_size:
        return [text]
    pieces: list[str] = []
    start = 0
    while start < len(text):
        end = min(start + chunk_size, len(text))
        piece = text[start:end].strip()
        if piece:
            pieces.append(piece)
        if end >= len(text):
            break
        start = end - overlap
    return pieces


def chunk_text(
    text: str, page_number: int, chunk_size: int, overlap: int
) -> list[ChunkDraft]:
    """将单页文本切分为若干 chunk。

    - 先按段落聚合，累计长度达到 chunk_size 即切出一个 chunk；
    - 单段超过 chunk_size 时按固定窗口二次切分并保留 overlap。
    """
    text = text.strip()
    if not text:
        return []

    drafts: list[ChunkDraft] = []
    buffer = ""

    def flush() -> None:
        nonlocal buffer
        content = buffer.strip()
        if content:
            drafts.append(
                ChunkDraft(
                    page_number=page_number,
                    content=content,
                    token_count=estimate_tokens(content),
                )
            )
        buffer = ""

    for para in _split_paragraphs(text):
        if len(para) > chunk_size:
            flush()
            for piece in _split_long(para, chunk_size, overlap):
                drafts.append(
                    ChunkDraft(
                        page_number=page_number,
                        content=piece,
                        token_count=estimate_tokens(piece),
                    )
                )
            continue

        candidate = f"{buffer}\n{para}" if buffer else para
        if len(candidate) <= chunk_size:
            buffer = candidate
        else:
            flush()
            buffer = para

    flush()
    return drafts


def chunk_pages(pages, chunk_size: int, overlap: int) -> list[ChunkDraft]:
    """对整份文档的逐页解析结果统一切分。

    Args:
        pages: list[ParsedPage]（来自 parser.parse_pdf）。
        chunk_size: 单个 chunk 字符数上限。
        overlap: 相邻 chunk 的重叠长度。

    Returns:
        按页码顺序展开的 ChunkDraft 列表。
    """
    all_drafts: list[ChunkDraft] = []
    for page in pages:
        all_drafts.extend(
            chunk_text(page.text, page.page_number, chunk_size, overlap)
        )
    return all_drafts
