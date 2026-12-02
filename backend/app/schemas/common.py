"""通用响应模型：统一错误结构与健康检查。"""

from pydantic import BaseModel


class ErrorResponse(BaseModel):
    """统一错误响应结构。

    所有业务/系统错误均按此结构返回：
    - code：机器可读错误码（如 NOT_FOUND / PARSE_FAILED / LLM_ERROR ...）
    - message：面向调用方的可读错误信息
    - detail：可选调试细节（禁止包含 api_key / 堆栈等敏感信息）
    """

    code: str
    message: str
    detail: str | None = None


class HealthResponse(BaseModel):
    """`GET /api/health` 健康检查响应。"""

    status: str = "ok"
    app: str
