"""文档解析模块：PyMuPDF 逐页提取文本，判定文本页 / 扫描页，选择性 OCR。"""

import logging
from dataclasses import dataclass, field
from pathlib import Path

import pymupdf as fitz

from app.core.config import settings

logger = logging.getLogger(__name__)

# 判定为扫描页的文本长度阈值（字符数）：单页可提取文本低于该值视为纯图页。
SCAN_PAGE_TEXT_THRESHOLD = 20


@dataclass
class ParsedPage:
    """单页解析结果。

    blocks：文本块及包围盒坐标，供「引用区域精确高亮」二期扩展点使用。
    当前版本前端按 citation.snippet 做文本匹配高亮，故 blocks 仅提取、不落库。
    """

    page_number: int  # 1 起
    text: str
    is_scan: bool = False
    blocks: list[dict] = field(default_factory=list)  # [{text, bbox:[x0,y0,x1,y1]}]


def _extract_text_blocks(page: fitz.Page) -> list[dict]:
    """提取文本块及其包围盒坐标。"""
    blocks: list[dict] = []
    for raw in page.get_text("blocks"):
        # raw = (x0, y0, x1, y1, text, block_no, block_type)
        x0, y0, x1, y1, text, _no, block_type = raw[:7]
        if block_type != 0:  # 0 表示文本块，1 表示图片块
            continue
        text = (text or "").strip()
        if text:
            blocks.append({"text": text, "bbox": [x0, y0, x1, y1]})
    return blocks


def is_scan_page(page: fitz.Page) -> bool:
    """判断单页是否为纯扫描图页（可提取文本过少）。"""
    return len(page.get_text().strip()) < SCAN_PAGE_TEXT_THRESHOLD


def _ocr_page(page: fitz.Page) -> str:
    """对扫描页执行 OCR（延迟导入，OCR 关闭时返回空串，不阻塞解析）。"""
    from app.services.ocr import recognize_page

    if not settings.enable_ocr:
        logger.info("ENABLE_OCR 关闭，扫描页文本留空")
        return ""
    try:
        return recognize_page(page)
    except Exception:  # noqa: BLE001 OCR 失败不阻塞整份文档解析
        logger.exception("OCR 识别失败，跳过该页")
        return ""


def parse_pdf(file_path: str | Path) -> list[ParsedPage]:
    """解析 PDF：逐页提取文本，判定文本页 / 扫描页。

    Args:
        file_path: PDF 文件路径。

    Returns:
        按页码顺序的 ParsedPage 列表。

    Raises:
        ValueError: 文件无法打开或不是有效 PDF 时抛出。
    """
    path = Path(file_path)
    try:
        doc = fitz.open(path)
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"无法打开 PDF 文件: {path.name}") from exc

    pages: list[ParsedPage] = []
    try:
        if doc.is_encrypted:
            raise ValueError("暂不支持加密 PDF")
        if doc.page_count > settings.max_pdf_pages:
            raise ValueError(f"PDF 最多允许 {settings.max_pdf_pages} 页")
        character_count = 0
        for idx, page in enumerate(doc, start=1):
            text = page.get_text().strip()
            if is_scan_page(page):
                pages.append(
                    ParsedPage(
                        page_number=idx,
                        text=_ocr_page(page),
                        is_scan=True,
                    )
                )
            else:
                pages.append(
                    ParsedPage(
                        page_number=idx,
                        text=text,
                        is_scan=False,
                        blocks=_extract_text_blocks(page),
                    )
                )
            character_count += len(pages[-1].text)
            if character_count > settings.max_pdf_text_chars:
                raise ValueError("PDF 提取文本超过允许的大小")
        return pages
    finally:
        doc.close()


def extract_page_text(file_path: str | Path, page_number: int) -> str:
    """提取指定页的纯文本（供 `GET /documents/{id}/pages/{n}` 使用）。

    Args:
        file_path: PDF 文件路径。
        page_number: 页码（1 起）。

    Returns:
        该页文本内容。

    Raises:
        ValueError: 页码越界或文件无法打开。
    """
    path = Path(file_path)
    try:
        doc = fitz.open(path)
    except Exception as exc:  # noqa: BLE001
        raise ValueError(f"无法打开 PDF 文件: {path.name}") from exc

    try:
        if page_number < 1 or page_number > doc.page_count:
            raise ValueError(f"页码越界: {page_number}")
        return doc[page_number - 1].get_text().strip()
    finally:
        doc.close()
