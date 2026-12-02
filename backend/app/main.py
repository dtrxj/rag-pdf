"""FastAPI 应用入口：路由注册、CORS、全局异常处理、启动建表。"""

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.api import auth, documents, email_auth, profile, qa, reader_insights
from app.core.config import settings
from app.core.database import async_session_factory, init_db
from app.core.exceptions import AppError
from app.schemas.common import ErrorResponse, HealthResponse

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """启动时初始化数据库，带重试以等待 DB 容器就绪。"""
    for attempt in range(30):
        try:
            await init_db()
            logger.info("数据库初始化完成")
            break
        except Exception:  # noqa: BLE001
            logger.warning("数据库尚未就绪，重试 %d/30", attempt + 1)
            await asyncio.sleep(2)
    else:
        raise RuntimeError("数据库初始化失败")
    yield


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    lifespan=lifespan,
    max_body_size=settings.max_pdf_bytes + 1024 * 1024,
    docs_url=None if settings.production else "/docs",
    redoc_url=None if settings.production else "/redoc",
    openapi_url=None if settings.production else "/openapi.json",
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# 路由
app.include_router(documents.router, prefix=settings.api_prefix)
app.include_router(qa.router, prefix=settings.api_prefix)
app.include_router(reader_insights.router, prefix=settings.api_prefix)
app.include_router(auth.router, prefix=settings.api_prefix)
app.include_router(profile.router, prefix=settings.api_prefix)
app.include_router(email_auth.router, prefix=settings.api_prefix)


@app.get(f"{settings.api_prefix}/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    """健康检查。"""
    try:
        async with asyncio.timeout(2), async_session_factory() as db:
            await db.execute(text("SELECT 1"))
    except (SQLAlchemyError, TimeoutError):
        raise AppError(503, "DATABASE_UNAVAILABLE", "数据库暂时不可用") from None
    return HealthResponse(app=settings.app_name)


# ---------------------------------------------------------------------------
# 全局异常处理：统一为 ErrorResponse{code, message, detail}
# ---------------------------------------------------------------------------

@app.exception_handler(AppError)
async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content=ErrorResponse(
            code=exc.code, message=exc.message, detail=exc.detail
        ).model_dump(),
    )


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(
    request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content=ErrorResponse(
            code=f"HTTP_{exc.status_code}", message=str(exc.detail)
        ).model_dump(),
    )


@app.exception_handler(RequestValidationError)
async def validation_error_handler(
    request: Request, exc: RequestValidationError
) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content=ErrorResponse(
            code="VALIDATION_ERROR",
            message="请求参数校验失败",
            detail=None,
        ).model_dump(),
    )


@app.exception_handler(Exception)
async def unhandled_error_handler(
    request: Request, exc: Exception
) -> JSONResponse:
    logger.exception("未处理异常")
    return JSONResponse(
        status_code=500,
        content=ErrorResponse(code="INTERNAL_ERROR", message="服务器内部错误").model_dump(),
    )
