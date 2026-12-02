from datetime import datetime, timezone
from io import BytesIO

from fastapi import APIRouter, Depends, Response, UploadFile
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.auth import UserResponse, user_response
from app.core.auth import protect_write, require_account
from app.core.database import get_db
from app.core.exceptions import AppError
from app.models import Account

AVATAR_LIMIT = 2 * 1024 * 1024
router = APIRouter(prefix="/auth", tags=["auth"], dependencies=[Depends(protect_write)],
                   max_body_size=AVATAR_LIMIT + 65536)


def require_member(account: Account = Depends(require_account)) -> Account:
    if account.is_guest:
        raise AppError(403, "MEMBER_REQUIRED", "请先注册账号")
    return account


class ProfileUpdate(BaseModel):
    displayName: str = Field(min_length=1, max_length=32)
    bio: str = Field(max_length=200)


@router.patch("/profile", response_model=UserResponse, max_body_size=8192)
async def update_profile(body: ProfileUpdate, account: Account = Depends(require_member),
                         db: AsyncSession = Depends(get_db)) -> UserResponse:
    if not body.displayName.strip():
        raise AppError(400, "EMPTY_DISPLAY_NAME", "请输入昵称")
    account.display_name = body.displayName.strip()
    account.bio = body.bio.strip()
    await db.commit()
    return user_response(account)


def prepare_avatar(data: bytes) -> bytes:
    try:
        with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as source:
            if max(source.size) > 2048 or getattr(source, "is_animated", False):
                raise AppError(400, "INVALID_AVATAR", "请选择边长不超过 2048 像素的静态 PNG 或 JPEG")
            image = ImageOps.exif_transpose(source).convert("RGBA")
            image.thumbnail((256, 256), Image.Resampling.LANCZOS)
            image.info.clear()
            output = BytesIO()
            image.save(output, format="PNG")
            return output.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        raise AppError(400, "INVALID_AVATAR", "请选择有效的 PNG 或 JPEG 图片") from None


@router.post("/avatar", response_model=UserResponse, form_limits={"max_files": 1, "max_fields": 0})
async def upload_avatar(file: UploadFile, account: Account = Depends(require_member),
                        db: AsyncSession = Depends(get_db)) -> UserResponse:
    data = await file.read(AVATAR_LIMIT + 1)
    if len(data) > AVATAR_LIMIT:
        raise AppError(413, "AVATAR_TOO_LARGE", "头像大小不能超过 2 MB")
    account.avatar_png = await run_in_threadpool(prepare_avatar, data)
    account.avatar_updated_at = datetime.now(timezone.utc)
    await db.commit()
    return user_response(account)


@router.get("/avatar")
async def get_avatar(account: Account = Depends(require_member),
                     db: AsyncSession = Depends(get_db)) -> Response:
    data = await db.scalar(select(Account.avatar_png).where(Account.id == account.id))
    if data is None:
        raise AppError(404, "NO_AVATAR", "尚未上传头像")
    return Response(data, media_type="image/png",
                    headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
