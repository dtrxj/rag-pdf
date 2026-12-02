# 后端服务镜像：Python 3.12 + FastAPI + worker
FROM python:3.12-slim

WORKDIR /app

# 关闭字节码与输出缓冲，便于容器内日志即时输出。
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# 上传文件落盘目录（compose 中会挂载卷）。
RUN mkdir -p /app/data/uploads

EXPOSE 8000

# 默认启动 API；worker 进程由 docker-compose 的 command 覆盖（python -m app.workers.worker）。
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
