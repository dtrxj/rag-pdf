"""Embedding 模块：API / 本地双模式开关。"""

import asyncio
import logging

from openai import AsyncOpenAI

from app.core.config import settings

logger = logging.getLogger(__name__)


class Embedder:
    """文本向量化封装。

    - api 模式（默认）：调用 OpenAI 兼容的 Embedding 接口（如 BGE-large-zh 服务）。
    - local 模式：本地加载 BGE-large-zh（可选扩展点，未在当前开发机验证）。
    """

    def __init__(self) -> None:
        self._client: AsyncOpenAI | None = None
        self._local_model = None

    @property
    def dim(self) -> int:
        """向量维度，须与数据库 vector(1024) 及模型输出一致。"""
        return settings.embedding_dim

    def _ensure_client(self) -> AsyncOpenAI:
        if self._client is None:
            self._client = AsyncOpenAI(
                base_url=settings.embedding_base_url,
                api_key=settings.embedding_api_key,
            )
        return self._client

    async def embed_documents(self, texts: list[str]) -> list[list[float]]:
        """批量向量化（分片入库用）。"""
        if not texts:
            return []
        if settings.embedding_mode == "local":
            return await self._local_embed(texts)
        return await self._api_embed(texts)

    async def embed_query(self, text: str) -> list[float]:
        """单条向量化（问题检索用）。"""
        vectors = await self.embed_documents([text])
        return vectors[0]

    async def _api_embed(self, texts: list[str]) -> list[list[float]]:
        if not settings.embedding_base_url:
            raise RuntimeError(
                "Embedding 未配置：EMBEDDING_BASE_URL 为空。请填写 OpenAI 兼容的 "
                "Embedding 服务地址（例如硅基流动 https://api.siliconflow.cn/v1）。"
            )
        if not settings.embedding_api_key:
            raise RuntimeError(
                "Embedding 未配置：EMBEDDING_API_KEY 为空。请填写 Embedding 服务 "
                "的 API Key（例如硅基流动控制台创建的密钥）。"
            )
        client = self._ensure_client()
        response = await client.embeddings.create(
            model=settings.embedding_model,
            input=texts,
        )
        # 按 index 排序，确保返回顺序与输入一致。
        items = sorted(response.data, key=lambda d: d.index)
        return [item.embedding for item in items]

    async def _local_embed(self, texts: list[str]) -> list[list[float]]:
        """本地 BGE-large-zh（可选扩展点，未在当前环境验证）。"""
        return await asyncio.to_thread(self._local_embed_sync, texts)

    def _local_embed_sync(self, texts: list[str]) -> list[list[float]]:
        if self._local_model is None:
            from sentence_transformers import SentenceTransformer  # 延迟导入

            self._local_model = SentenceTransformer(settings.embedding_model)
        vectors = self._local_model.encode(texts, normalize_embeddings=True)
        return vectors.tolist()
