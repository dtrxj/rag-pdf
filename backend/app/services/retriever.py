"""检索引擎：向量检索 + BM25 关键词检索 + RRF 融合 + 阈值判断。

初版【不实现】rerank 重排，仅在此处保留注释扩展点。
"""

import logging
import uuid
from dataclasses import dataclass

from rank_bm25 import BM25Okapi
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models import Chunk
from app.services.embedding import Embedder

logger = logging.getLogger(__name__)


@dataclass
class RetrievedChunk:
    """检索命中的分片。"""

    chunk_id: uuid.UUID
    page_number: int
    content: str
    score: float  # RRF 融合分


def _tokenize(text: str) -> list[str]:
    """简单分词：CJK 按单字、英文/数字按词。

    说明：未引入 jieba 等分词库；如需更优中文分词可作为二期优化点。
    """
    tokens: list[str] = []
    buf = ""
    for ch in text:
        if "一" <= ch <= "鿿":
            if buf:
                tokens.append(buf.lower())
                buf = ""
            tokens.append(ch)
        elif ch.isalnum():
            buf += ch
        else:
            if buf:
                tokens.append(buf.lower())
                buf = ""
    if buf:
        tokens.append(buf.lower())
    return tokens


def rrf_fusion(
    rankings: list[list[uuid.UUID]], k: int = 60
) -> dict[uuid.UUID, float]:
    """RRF（Reciprocal Rank Fusion）合并多路排序结果。

    Args:
        rankings: 多路召回结果，每路为按相关度降序排列的 chunk_id 列表。
        k: 平滑常数（默认 60）。

    Returns:
        {chunk_id: rrf_score}
    """
    scores: dict[uuid.UUID, float] = {}
    for ranking in rankings:
        for rank, chunk_id in enumerate(ranking, start=1):
            scores[chunk_id] = scores.get(chunk_id, 0.0) + 1.0 / (k + rank)
    return scores


class Retriever:
    """混合检索器：向量 + BM25，RRF 融合，阈值过滤。"""

    def __init__(self, session: AsyncSession, embedder: Embedder) -> None:
        self.session = session
        self.embedder = embedder

    async def retrieve(
        self, document_id: uuid.UUID, question: str
    ) -> list[RetrievedChunk]:
        """执行两路召回并 RRF 融合，按阈值过滤。

        Returns:
            按融合分降序的命中分片；若最高分低于阈值，返回空列表（表示无证据）。
        """
        # 一次性取出该文档全部分片（BM25 需要全量建索引）。
        result = await self.session.execute(
            select(Chunk.id, Chunk.page_number, Chunk.content).where(
                Chunk.document_id == document_id
            )
        )
        rows = result.all()
        if not rows:
            return []

        chunk_map = {
            row[0]: {"page_number": row[1], "content": row[2]} for row in rows
        }

        vector_hits = await self._vector_search(document_id, question)
        vector_ids = [cid for cid, _ in vector_hits]
        bm25_ids = self._bm25_search(rows, question)

        # rerank 重排：二期扩展点（此处不实现）。

        fused = rrf_fusion([vector_ids, bm25_ids], k=settings.rrf_k)
        if not fused:
            return []

        ranked = sorted(fused.items(), key=lambda kv: kv[1], reverse=True)
        top = ranked[: settings.rrf_top_n]

        # 相关性门限用「向量余弦相似度」判定，而非 RRF 融合分：
        # RRF 是倒数排名（量级 ~0.01-0.03），不适合做绝对相关性阈值；
        # 相似度 = 1 - 余弦距离，范围 [0,1]，语义上可直接与阈值比较。
        best_sim = 1.0 - min(d for _, d in vector_hits) if vector_hits else 0.0
        if best_sim < settings.relevance_threshold:
            logger.info(
                "检索最高相似度 %.4f 低于阈值 %.4f，判定无证据",
                best_sim,
                settings.relevance_threshold,
            )
            return []

        return [
            RetrievedChunk(
                chunk_id=cid,
                page_number=chunk_map[cid]["page_number"],
                content=chunk_map[cid]["content"],
                score=score,
            )
            for cid, score in top
        ]

    async def _vector_search(
        self, document_id: uuid.UUID, question: str
    ) -> list[tuple[uuid.UUID, float]]:
        """pgvector 余弦相似度召回 Top-K，返回 (chunk_id, 余弦距离) 列表。

        余弦距离 = 1 - 余弦相似度，值越小越相关。
        """
        query_vector = await self.embedder.embed_query(question)
        distance = Chunk.embedding.cosine_distance(query_vector)
        stmt = (
            select(Chunk.id, distance.label("distance"))
            .where(
                Chunk.document_id == document_id,
                Chunk.embedding.is_not(None),
            )
            .order_by(distance)
            .limit(settings.vector_top_k)
        )
        result = await self.session.execute(stmt)
        return [(row[0], float(row[1])) for row in result.all()]

    def _bm25_search(self, rows, question: str) -> list[uuid.UUID]:
        """BM25 关键词召回 Top-K。"""
        ids = [row[0] for row in rows]
        corpus = [_tokenize(row[2]) for row in rows]
        query_tokens = _tokenize(question)
        if not query_tokens or not corpus:
            return []
        bm25 = BM25Okapi(corpus)
        scores = bm25.get_scores(query_tokens)
        ranked = sorted(zip(ids, scores), key=lambda x: x[1], reverse=True)
        return [cid for cid, _ in ranked[: settings.bm25_top_k]]
