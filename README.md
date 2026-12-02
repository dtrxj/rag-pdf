# 页舟 · 文档阅读与问答（RAG-PDF）

基于 RAG 的 PDF 阅读与文档问答系统 v0.1。

主流程：上传 PDF → 后台自动解析/向量化 → 就文档内容提问 → SSE 流式回答；每个结论
附带 `[第X页]` 页码引用，点击引用可跳转到 PDF 对应页并高亮；检索不到证据时明确拒答，
禁止大模型幻觉编造。

## 技术栈

- 后端：Python 3.12 / FastAPI / SQLAlchemy 2.0（异步）/ Pydantic v2
- 数据库：PostgreSQL 16 + pgvector 0.7（向量维度 1024）
- 检索：向量检索 + BM25 + RRF 融合（初版不含 rerank）
- LLM：DeepSeek（OpenAI 兼容接口，流式输出）
- 前端：React 18.3 + Vite 5 + PDF.js 6
- 部署：Docker Compose 多容器

## 目录结构

```
.
├── docker-compose.yml
├── .env.example
├── backend/
│   ├── Dockerfile
│   ├── .dockerignore           # 构建时排除 __pycache__/tests 等
│   ├── requirements.txt        # 运行时依赖（版本对齐）
│   ├── requirements-ocr.txt    # 可选 OCR 依赖（默认不装）
│   ├── init.sql                # 数据库基础 DDL，账号与归属迁移由后端启动执行
│   ├── pytest.ini
│   ├── tests/                  # 单元测试
│   └── app/
│       ├── main.py             # 应用入口、CORS、全局异常处理
│       ├── core/               # config / database / exceptions
│       ├── models/             # Document / Chunk / QaRecord / Task
│       ├── schemas/            # Pydantic v2 请求/响应模型
│       ├── api/                # documents / qa 路由
│       ├── services/           # parser / ocr / chunker / embedding /
│       │                       # retriever / generator / queue
│       └── workers/worker.py   # 自研 DB 租约队列消费进程
└── frontend/
    ├── Dockerfile
    ├── .dockerignore           # 构建时排除 node_modules/dist
    ├── nginx.conf
    └── src/                    # React 前端源码（5 页 SPA + hash 路由）
        ├── pages/              # Login / Documents / Reader / History / Settings
        ├── components/         # PdfViewer / ChatPanel / TopNav / ui / icons
        ├── store/              # auth / documents / chat / settings / toast 上下文
        ├── api/                # documents / qa 真实后端接口封装
        ├── lib/                # ask(SSE/mock) / storage / validate / format / status
        ├── config.ts           # USE_MOCK_BACKEND 开关与配额常量
        ├── router.ts           # 轻量 hash 路由
        ├── types.ts            # 前端类型定义
        ├── App.tsx             # 应用入口 + Provider + 路由守卫
        └── index.css           # 全局设计系统（深蓝 / 米白学术风）
```

## 快速启动（Docker Compose）

1. 准备环境变量：

   ```bash
   cp .env.example .env
   # 编辑 .env，至少填写 LLM_API_KEY（DeepSeek）与 EMBEDDING_* 相关配置
   ```

2. 一键拉起（首次会自动建表并启用 vector 扩展）：

   ```bash
   docker compose up -d --build
   ```

3. 访问：

   - 前端：http://localhost:5173
   - 后端健康检查：http://localhost:8000/api/health

4. 日常运维：

   ```bash
   docker compose up -d              # 日常启动（镜像已构建，无需 --build）
   docker compose up -d --build      # 改动前端/后端源码后重建镜像
   docker compose ps                 # 查看运行状态
   docker compose logs -f backend    # 查看某服务日志（postgres/backend/worker/frontend）
   docker compose down               # 停止（数据保留）
   docker compose down -v            # 停止并清空数据卷（删除已上传文档，慎用）
   ```

   `--build` 仅在源码或依赖变化时才需要；日常只需 `up -d`。

## 本地开发（不使用 Docker）

后端（复用 conda 环境 `langchain`，Python 3.12）：

```bash
cd backend
pip install -r requirements.txt
export DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:5432/rag_pdf
uvicorn app.main:app --reload           # API
python -m app.workers.worker            # 后台 worker（另开终端）
```

前端：

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173，/api 已代理到 localhost:8000
```

## 前端说明

前端为 5 页单页应用（hash 路由，无额外路由依赖），页面：

1. **登录注册**：账号储存在 PostgreSQL，密码使用 Argon2id 散列。登录会话由后端签发和撤销。密码本地至少 6 位，生产至少 12 位，最多 128 位且不含空格。游客可从个人中心升级，保留现有文档、问答和本浏览器中的批注。
2. **我的文档**：容量面板、状态筛选（可阅读/处理中/有提示/失败/清理中）、文件名搜索、网格/列表切换、重新索引/删除。
3. **阅读器 + 智能面板**：PDF 支持缩略图、全文查找、适宽、页码跳转和选区高亮。智能面板包含概览、带页码的流式问答、当前页翻译、可折叠思维导图和注释。导图支持把当前展开的内容导出为 PNG 或 SVG。概览和导图最多取 16 个有文本的页面作为代表，AI 功能共用问答限额。
4. **问答历史**：按时间倒序、搜索、单删/批量删、点击跳回阅读器并定位会话。删除同步清理该会话关联的服务端记录。更新前产生的未关联记录可在阅读器的问答面板里按文档清理。
5. **个人中心**：修改昵称和简介、上传头像、邮箱验证与找回密码、修改密码、查看容量和清空当前账号的数据。

在阅读器选择「转换导出」可按页码范围下载 PNG、JPG 或 TXT。图片单次最多 20 页，多页会打包为 ZIP。TXT 仅提取原 PDF 的文本层。「编辑 PDF」支持旋转、重排、移除、提取页面和添加单行文字标记，下载结果保存为 PDF 副本。

数据源切换由 `frontend/src/config.ts` 的 `USE_MOCK_BACKEND` 控制：

- `false`（默认）：账号、文档、配额和问答走后端，批注及浏览器内会话按账号保存。
- `true`：使用离线游客演示。用 `VITE_USE_MOCK_BACKEND=true npm run dev` 启动。

本地游客会话有效 8 小时，退出后失效。生产模式关闭游客登录。旧版浏览器账号没有服务端账号，需要重新注册。旧文档和索引保留，升级后未分配给账号的记录不会通过 API 返回。

运行测试：

```bash
cd backend
pip install pytest
pytest
```

## 生产部署

1. 在部署主机的 `.env` 中设置数据库随机密码和模型密钥。数据库密码至少 20 位，建议使用 48 位随机十六进制字符。已有 PostgreSQL 数据卷需要先在数据库内轮换角色密码，单改 `.env` 不会改变数据库角色密码。
2. 将域名解析到服务器，在 `.env` 填写 `SITE_DOMAIN` 并让公网能访问 80/443。执行 `docker compose -f docker-compose.yml -f docker-compose.production.yml --profile https up -d --build --wait`。Caddy 负责 HTTPS，Nginx 只从其固定内网地址接收真实访客地址。数据库和 FastAPI 不发布端口，前端的调试端口仅绑定回环地址。
3. 使用自有 HTTPS 代理时省略 `--profile https`。代理转发到 `127.0.0.1:${FRONTEND_PORT}`（默认 5173），覆盖外来 `X-Forwarded-For` 并关闭 SSE 缓冲。将 `TRUSTED_PROXY_CIDR` 设置为 Nginx 实际看到的该代理地址，避免信任整个公网。
4. 配好 SMTP 后设置至少 24 位随机 `REGISTRATION_INVITE_CODE`，留空时只允许现有账号登录。受邀用户须先绑定并验证邮箱才能上传、重新索引或使用 AI。每账号每天默认可发起 8 次上传或重索引，仍受全站预算限制。生产模式拒绝旧游客会话。
5. 用两个网络检查真实 IP 限流、用两个账号核对文档权限，并完成邮件收件和恢复验收。

真实服务将文档文本交给配置的向量服务，并将检索片段、问题和近期会话交给配置的问答模型。生产模型密钥只通过服务端环境变量提供。

### 启用邮箱验证

在 `.env` 设置邮件服务提供的 `SMTP_HOST`、`SMTP_PORT`、`SMTP_FROM`、`SMTP_USERNAME` 和 `SMTP_PASSWORD`。端口 465 使用隐式 TLS，其他端口使用 STARTTLS。用 `python -c "import secrets; print(secrets.token_urlsafe(32))"` 分别生成独立的 `EMAIL_CODE_SECRET` 和邀请码。生产环境使用新签发的 SMTP 授权码。重新创建后端后，用自己的邮箱验证收件、绑定和密码重置。

### 备份与恢复

在 Linux 服务器的项目目录运行 `bash ops/backup.sh`。脚本会暂停正在运行的 API 和 worker 以保证数据库与 PDF 一致，备份结束后会恢复服务。备份包含数据库转储、PDF 归档和 SHA-256 校验文件，默认保存在忽略提交的 `backups/`。定期将备份复制到独立、受访问控制的存储，并按需要加密。

在独立的空白测试实例验证恢复。先校验 `sha256sum -c SHA256SUMS`，只启动 PostgreSQL，并准备好相同版本的后端镜像。将下面的 `compose` 替换为指向该独立实例的 Compose 命令，包括该实例自己的项目名及环境文件。

```bash
compose exec -T postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --single-transaction' < postgres.dump
compose run --rm --no-deps -T --entrypoint tar backend -xzf - -C /app/data/uploads < uploads.tar.gz
```

恢复实例启动后核对文档数量、打开 PDF 并验证问答。

需要恢复旧文档时，先注册对应账号，再由部署人员指定文件归属。以下命令只接受仍有原件、且尚未分配的旧共享文档 UUID。

```bash
docker compose exec backend python -m app.adopt_legacy 用户名 文档UUID
```

Git 仓库应只包含源码和配置模板。`.env`、生成物、本地复盘及上传文件已列入忽略规则。生产数据库和上传量应单独备份。

## 环境变量说明

关键配置均走环境变量，完整清单与默认值见 `.env.example`，包括：

- `DATABASE_URL`：数据库连接串（容器内自动覆盖为 `postgres` 主机名）
- `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL`：DeepSeek 接口配置
- `EMBEDDING_MODE`：`api`（默认）/ `local`；`EMBEDDING_DIM` 须与 `vector(1024)` 一致
- `VECTOR_TOP_K` / `BM25_TOP_K` / `RRF_TOP_N` / `RELEVANCE_THRESHOLD`：检索参数
- `LEASE_DURATION_SECONDS` / `MAX_RETRY_COUNT` / `WORKER_ID`：租约队列参数
- `ENABLE_OCR`：扫描页 OCR 开关（默认关闭）
- `DAILY_QUESTION_BUDGET` / `DAILY_INDEX_BUDGET`：按 UTC 计算的全站每日问答和索引预算

## 接口清单

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/documents` | 上传 PDF，返回 `document_id` |
| GET | `/api/documents` | 列出当前账号的文档（按时间倒序，含失败信息） |
| GET | `/api/documents/{id}` | 文档元数据与解析状态 |
| DELETE | `/api/documents/{id}` | 删除文档（级联删除分片/问答/任务与文件） |
| POST | `/api/documents/{id}/reindex` | 重新索引失败文档（清理旧分片/任务后重新解析） |
| GET | `/api/documents/{id}/file` | 读取当前会话可访问的 PDF 原件 |
| GET | `/api/documents/{id}/pages/{n}` | 指定页文本 |
| POST | `/api/documents/{id}/ask` | SSE 流式问答 |
| POST | `/api/documents/{id}/insights` | 文档概览、当前页翻译与结构化思维导图 |
| POST | `/api/documents/{id}/export` | 按页转换图片或文本、下载编辑后的 PDF 副本 |
| GET | `/api/documents/{id}/qa` | 历史问答记录 |
| GET | `/api/health` | 健康检查 |
| GET | `/api/auth/me` | 当前登录状态与密码要求 |
| POST | `/api/auth/{register,login,logout,password,guest}` | 账号、会话和密码操作 |

## 二期扩展点（后端暂未实现）

- 批注跨浏览器同步
- 会话同步与问答收藏跨浏览器同步
- rerank 重排
- 本地 embedding 模式（需 torch + sentence-transformers）
- 扫描页 OCR（需 `pip install -r requirements-ocr.txt` 并 `ENABLE_OCR=true`）

## 已知限制

- PDF 预览从服务端读取受权限保护的原件。原件缺失时会提示重新上传。
- 本地游客资料暂无定期清理，生产模式禁用游客。
- BM25 分词为轻量实现（CJK 按单字、英文按词），未引入 jieba。
- `token_count` 为近似估算值，非精确 token 数。
