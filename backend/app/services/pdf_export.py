import re
from io import BytesIO
from pathlib import Path
from typing import Literal
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

import pymupdf as fitz
from pydantic import BaseModel, Field, field_validator

from app.core.config import settings

IMAGE_PAGE_LIMIT = 20
MAX_EXPORT_BYTES = 32 * 1024 * 1024


class PdfExportError(ValueError):
    pass


class ExportPage(BaseModel):
    number: int = Field(ge=1, strict=True)
    rotation: Literal[0, 90, 180, 270] = 0
    label: str = Field(default="", max_length=44)
    position: Literal["top", "bottom"] = "top"

    @field_validator("label")
    @classmethod
    def single_line(cls, value: str) -> str:
        if value and not value.isprintable():
            raise ValueError("文字标记只能使用可显示的单行文字")
        return value.strip()


class ExportRequest(BaseModel):
    format: Literal["pdf", "png", "jpg", "txt", "docx"]
    pages: list[ExportPage] = Field(min_length=1, max_length=settings.max_pdf_pages)


def _page_text_sections(doc: fitz.Document, pages: list[ExportPage]) -> list[str]:
    sections: list[str] = []
    length = 0
    for item in pages:
        text = doc[item.number - 1].get_text(sort=True).strip()
        if text:
            length += len(text)
            if length > settings.max_pdf_text_chars:
                raise PdfExportError("文字过多，请缩小导出页码范围")
            sections.append(f"—— 原第 {item.number} 页 ——\n{text}")
    if not sections:
        raise PdfExportError("所选页面没有可提取文字。扫描页可导出为图片。")
    return sections


def _text_to_docx(text: str) -> bytes:
    text = re.sub(r"[^\t\n\r\x20-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]", "", text)
    paragraphs = "".join(
        f'<w:p><w:r><w:t xml:space="preserve">{escape(line)}</w:t></w:r></w:p>'
        for line in text.splitlines()
    )
    stream = BytesIO()
    with ZipFile(stream, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml",
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Override PartName="/word/document.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
            '</Types>')
        archive.writestr("_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Target="word/document.xml" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"/>'
            '</Relationships>')
        archive.writestr("word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            f'<w:body>{paragraphs}</w:body></w:document>')
    return stream.getvalue()


def _render_page(page: fitz.Page, format: str) -> bytes:
    edge = max(page.rect.width, page.rect.height)
    if edge <= 0:
        raise PdfExportError("页面尺寸无效，无法导出图片")
    scale = min(2, 1600 / edge)
    pixmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csRGB, alpha=False)
    return pixmap.tobytes("jpeg", jpg_quality=88) if format == "jpg" else pixmap.tobytes("png")


def _pages_to_images(doc: fitz.Document, request: ExportRequest) -> tuple[bytes, str]:
    if len(request.pages) > IMAGE_PAGE_LIMIT:
        raise PdfExportError(f"图片单次最多导出 {IMAGE_PAGE_LIMIT} 页，请缩小页码范围")
    if len(request.pages) == 1:
        return _render_page(doc[request.pages[0].number - 1], request.format), request.format
    stream = BytesIO()
    with ZipFile(stream, "w") as archive:
        for item in request.pages:
            data = _render_page(doc[item.number - 1], request.format)
            if stream.tell() + len(data) > MAX_EXPORT_BYTES:
                raise PdfExportError("图片压缩包过大，请缩小导出页码范围")
            archive.writestr(f"page-{item.number:03d}.{request.format}", data)
    return stream.getvalue(), "zip"


def _insert_label(page: fitz.Page, font: fitz.Font, item: ExportPage) -> None:
    if any(not font.has_glyph(ord(character)) for character in item.label):
        raise PdfExportError(f"原第 {item.number} 页的文字标记包含不支持的字符")
    # Set content coordinates to match the rotated preview.
    if page.rotation:
        page.remove_rotation()
    width, height = page.rect.width, page.rect.height
    size = min(14, height * 0.045, width * 0.92 / font.text_length(item.label, fontsize=1))
    if size < 6:
        raise PdfExportError(f"原第 {item.number} 页的文字标记过长或页面太小")
    baseline = height * 0.04 + size if item.position == "top" else height * 0.96 - size * 0.22
    page.insert_font(fontname="YezhouLabel", fontbuffer=font.buffer)
    page.insert_text((width * 0.04, baseline), item.label, fontname="YezhouLabel", fontsize=size,
                     color=(0.08, 0.37, 0.32))


def _edited_pdf(doc: fitz.Document, pages: list[ExportPage]) -> bytes:
    if doc.get_sigflags() == 3:
        raise PdfExportError("已签名的 PDF 可转换为图片或文本，请使用未签名原件编辑")
    doc.select([item.number - 1 for item in pages])
    font = fitz.Font("cjk") if any(item.label for item in pages) else None
    for index, item in enumerate(pages):
        page = doc[index]
        if item.rotation:
            page.set_rotation((page.rotation + item.rotation) % 360)
        if item.label and font:
            _insert_label(page, font, item)
    doc.scrub(
        javascript=True, attached_files=False, clean_pages=False, embedded_files=False,
        hidden_text=False, metadata=False, redactions=False, remove_links=False,
        reset_fields=False, reset_responses=False, thumbnails=False, xml_metadata=False,
    )
    return doc.tobytes(garbage=3, deflate=True)


def export_document(path: Path, request: ExportRequest) -> tuple[bytes, str]:
    try:
        with fitz.open(path) as doc:
            if not doc.is_pdf or doc.is_encrypted or doc.page_count > settings.max_pdf_pages:
                raise PdfExportError("此 PDF 已加密、格式无效或页数超过上限")
            numbers = [item.number for item in request.pages]
            if len(numbers) != len(set(numbers)) or max(numbers) > doc.page_count:
                raise PdfExportError("所选页码重复或超出文档范围")
            if request.format == "pdf":
                result = _edited_pdf(doc, request.pages), "pdf"
            elif request.format in ("txt", "docx"):
                text = "\n\n".join(_page_text_sections(doc, request.pages)) + "\n"
                data = _text_to_docx(text) if request.format == "docx" else text.encode("utf-8")
                result = data, request.format
            else:
                result = _pages_to_images(doc, request)
    except (fitz.FileDataError, RuntimeError, OSError) as error:
        raise PdfExportError("无法生成导出文件，请检查 PDF 是否完整") from error
    if len(result[0]) > MAX_EXPORT_BYTES:
        raise PdfExportError("导出文件过大，请减少页数")
    return result
