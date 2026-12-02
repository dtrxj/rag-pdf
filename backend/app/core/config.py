"""应用配置模块。

所有配置项统一通过 pydantic-settings 的 `Settings` 类从环境变量 / `.env` 文件读取，
业务代码中禁止硬编码数据库连接串、LLM 密钥等敏感信息。

字段名与 `.env` 中的变量名一一对应（大小写不敏感），例如：
    DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5432/rag_pdf
    LLM_API_KEY=sk-...
"""

from functools import lru_cache
from urllib.parse import urlsplit

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """全局配置单例。

    覆盖范围：
    - 应用与 CORS
    - 数据库连接（SQLAlchemy 异步引擎 + psycopg3）
    - DeepSeek LLM（OpenAI 兼容接口）
    - Embedding（API / 本地双模式开关，本地模式为二期扩展点）
    - 检索（Top-K、RRF、相关性阈值）
    - 切分（chunk 长度 / overlap）
    - 自研 DB 租约任务队列
    - OCR 开关
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        hide_input_in_errors=True,
    )

    # ------------------------------------------------------------------ 应用
    app_name: str = "智能文档阅读与问答助手"
    api_prefix: str = "/api"
    debug: bool = False
    production: bool = False
    allow_guest: bool = True
    max_pdf_bytes: int = 20 * 1024 * 1024
    max_pdf_pages: int = 200
    max_pdf_text_chars: int = 1_000_000
    daily_question_budget: int = Field(200, gt=0)
    daily_index_budget: int = Field(40, gt=0)
    daily_account_index_budget: int = Field(8, gt=0)
    registration_invite_code: str = Field(default="", max_length=128, repr=False)
    smtp_host: str = ""
    smtp_port: int = Field(587, ge=1, le=65535)
    smtp_username: str = ""
    smtp_password: str = ""
    smtp_from: str = ""
    email_code_secret: str = ""

    # ---------------------------------------------------------------- 数据库
    # SQLAlchemy 2.0 异步引擎 + psycopg3 驱动，URL 形如：
    #   postgresql+psycopg://user:password@host:port/dbname
    database_url: str = "postgresql+psycopg://postgres:postgres@localhost:5432/rag_pdf"

    # ---------------------------------------------------------------- 存储
    # 上传 PDF 的落盘目录（API 与 worker 共享；容器内建议挂载卷）。
    storage_dir: str = "./data/uploads"

    # ---------------------------------------------------------------- LLM
    # DeepSeek 走 OpenAI 兼容接口，由 openai SDK 接入（不裸写 HTTP 调用）。
    llm_base_url: str = "https://api.deepseek.com"
    llm_api_key: str = ""
    llm_model: str = "deepseek-chat"
    llm_temperature: float = 0.0
    llm_timeout_seconds: float = 60.0
    llm_max_retries: int = 2

    # ------------------------------------------------------------ Embedding
    # api  = 调用远端 Embedding 接口（初版默认）
    # local = 本地加载 BGE-large-zh（二期扩展点，需 torch）
    embedding_mode: str = "api"
    embedding_dim: int = 1024
    embedding_base_url: str = ""
    embedding_api_key: str = ""
    embedding_model: str = "BAAI/bge-large-zh-v1.5"

    # -------------------------------------------------------------- 检索
    vector_top_k: int = 10              # 向量召回条数
    bm25_top_k: int = 10                # BM25 召回条数
    rrf_top_n: int = 5                  # RRF 融合后送入生成的条数
    rrf_k: int = 60                     # RRF 平滑常数
    relevance_threshold: float = 0.3    # 向量余弦相似度低于该阈值判定无证据 → 拒答

    # -------------------------------------------------------------- 切分
    chunk_size: int = 500               # 单个 chunk 的字符数上限
    chunk_overlap: int = 80             # 相邻 chunk 的上下文重叠长度

    # ---------------------------------------------------------- 任务队列
    lease_duration_seconds: int = 120        # 任务租约时长（秒）
    max_retry_count: int = 3                 # 任务最大重试次数
    worker_poll_interval_seconds: float = 2.0  # worker 轮询间隔（秒）
    worker_id: str = "worker-1"              # 当前 worker 标识（租约持有者）

    # ---------------------------------------------------------------- OCR
    # 关闭时（默认）完全不导入 PaddleOCR 相关包，扫描页文本留空并记录日志。
    enable_ocr: bool = False

    # --------------------------------------------------------------- CORS
    # 逗号分隔的前端来源列表。
    cors_origins: str = "http://localhost:5173,http://localhost:3000"

    @property
    def cors_origin_list(self) -> list[str]:
        """将逗号分隔的 CORS 来源解析为列表。"""
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def password_minimum(self) -> int:
        return 12 if self.production else 6

    @property
    def email_enabled(self) -> bool:
        return bool(self.smtp_host and self.smtp_from and len(self.email_code_secret) >= 32
                    and (not self.smtp_username or self.smtp_password))

    @property
    def registration_open(self) -> bool:
        return not self.production or bool(self.registration_invite_code and self.email_enabled)

    @model_validator(mode="after")
    def validate_production(self):
        if self.production:
            if self.registration_invite_code and len(self.registration_invite_code) < 24:
                raise ValueError("生产注册邀请码至少需要 24 位")
            database_password = urlsplit(self.database_url).password or ""
            if len(database_password) < 20 or self.debug:
                raise ValueError("生产模式须使用至少 20 位的数据库密码，并关闭调试")
            if any(not url.startswith("https://") for url in self.cors_origin_list):
                raise ValueError("生产模式仅允许 HTTPS 跨域来源")
        return self


@lru_cache
def get_settings() -> Settings:
    """返回缓存的全局配置单例。"""
    return Settings()


# 模块级单例，业务代码 `from app.core.config import settings` 直接使用。
settings = get_settings()
