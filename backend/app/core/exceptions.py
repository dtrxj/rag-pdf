"""统一业务异常与错误码。

API 层抛出 AppError，由 main.py 的全局异常处理器统一渲染为
schemas.common.ErrorResponse{code, message, detail}，保证错误结构一致。
"""


class AppError(Exception):
    """携带 HTTP 状态码与机器可读错误码的业务异常。"""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        detail: str | None = None,
    ) -> None:
        self.status_code = status_code
        self.code = code
        self.message = message
        self.detail = detail
        super().__init__(message)
