from io import BytesIO
from zipfile import ZipFile

import pymupdf as fitz
import pytest
from PIL import Image

from app.services.pdf_export import ExportPage, ExportRequest, PdfExportError, export_document


@pytest.fixture
def pdf_path(tmp_path):
    path = tmp_path / "original.pdf"
    with fitz.open() as document:
        for text in ("FIRST", "SECOND", "THIRD"):
            page = document.new_page(width=250, height=430)
            page.insert_text((35, 85), text)
        document[2].set_rotation(90)
        document.save(path)
    return path


def test_edit_reorders_rotates_removes_and_adds_chinese_to_copy(pdf_path):
    original = pdf_path.read_bytes()
    data, extension = export_document(pdf_path, ExportRequest(format="pdf", pages=[
        ExportPage(number=3, rotation=90, label="已审核", position="bottom"),
        ExportPage(number=1, rotation=90),
    ]))
    assert extension == "pdf"
    with fitz.open(stream=data, filetype="pdf") as result:
        assert len(result) == 2
        assert "THIRD" in result[0].get_text()
        assert "已审核" in result[0].get_text()
        assert result[0].rect.height > result[0].rect.width
        label = result[0].search_for("已审核")[0]
        assert label.y0 > result[0].rect.height * 0.85
        assert "FIRST" in result[1].get_text()
        assert result[1].rotation == 90
    assert pdf_path.read_bytes() == original


def test_text_png_and_jpeg_zip_match_selected_pages(pdf_path):
    selection = [ExportPage(number=3), ExportPage(number=1)]
    data, extension = export_document(pdf_path, ExportRequest(format="txt", pages=selection))
    text = data.decode("utf-8")
    assert extension == "txt"
    assert text.index("THIRD") < text.index("FIRST")
    assert "SECOND" not in text

    data, extension = export_document(pdf_path, ExportRequest(format="png", pages=selection[:1]))
    assert extension == "png"
    with Image.open(BytesIO(data)) as png:
        assert png.format == "PNG" and png.width > png.height
    data, extension = export_document(pdf_path, ExportRequest(format="jpg", pages=selection))
    assert extension == "zip"
    with ZipFile(BytesIO(data)) as archive:
        assert archive.namelist() == ["page-003.jpg", "page-001.jpg"]
        with Image.open(BytesIO(archive.read("page-001.jpg"))) as jpg:
            assert jpg.format == "JPEG" and jpg.width < jpg.height


@pytest.mark.parametrize("numbers", [[4], [1, 1]])
def test_invalid_page_selection_fails(pdf_path, numbers):
    request = ExportRequest(format="pdf", pages=[ExportPage(number=number) for number in numbers])
    with pytest.raises(PdfExportError, match="页码"):
        export_document(pdf_path, request)


def test_blank_text_and_large_image_range_are_rejected(tmp_path):
    path = tmp_path / "blank.pdf"
    with fitz.open() as document:
        for _ in range(21):
            document.new_page()
        document.save(path)
    for format in ("txt", "docx"):
        with pytest.raises(PdfExportError, match="没有可提取文字"):
            export_document(path, ExportRequest(format=format, pages=[ExportPage(number=1)]))
    pages = [ExportPage(number=number) for number in range(1, 22)]
    with pytest.raises(PdfExportError, match="20 页"):
        export_document(path, ExportRequest(format="png", pages=pages))
