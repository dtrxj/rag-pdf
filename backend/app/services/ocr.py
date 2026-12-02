"""可选 OCR 模块（二期扩展点）。

仅当 `settings.enable_ocr` 为 True 时才延迟导入 PaddleOCR；
关闭时本模块不 import 任何 paddle 相关包，扫描页文本留空。

注意：本模块涉及本地 PaddleOCR，未在当前开发机安装验证，属于可选扩展点，
请勿将其运行结果视为已验证能力。
"""

import logging

logger = logging.getLogger(__name__)

_ocr_engine = None  # 延迟加载的 PaddleOCR 单例


def _get_engine():
    """延迟加载 PaddleOCR 单例（仅在启用且首次调用时导入）。"""
    global _ocr_engine
    if _ocr_engine is None:
        from paddleocr import PaddleOCR  # 延迟导入，避免关闭时引入依赖

        _ocr_engine = PaddleOCR(use_angle_cls=True, lang="ch", show_log=False)
    return _ocr_engine


def recognize_page(page) -> str:
    """对单个 PyMuPDF 页面执行 OCR，返回识别文本。

    Args:
        page: PyMuPDF 的 fitz.Page 对象。

    Returns:
        识别出的文本；OCR 关闭时返回空串。
    """
    from app.core.config import settings

    if not settings.enable_ocr:
        return ""

    import numpy as np  # 延迟导入

    engine = _get_engine()
    # 渲染页面为图像，PaddleOCR 接受 numpy 数组。
    pix = page.get_pixmap(dpi=200)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
        pix.height, pix.width, pix.n
    )
    # pix.n 通常为 3(RGB) 或 4(RGBA)；PaddleOCR 需要 RGB，去除 alpha 通道。
    if pix.n == 4:
        img = img[:, :, :3]

    result = engine.ocr(img, cls=True)
    lines: list[str] = []
    # PaddleOCR 返回结构：[[ [box, (text, conf)], ... ]]
    for page_result in result or []:
        for item in page_result or []:
            lines.append(item[1][0])
    return "\n".join(lines)
