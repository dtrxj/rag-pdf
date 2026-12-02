// 前端全局配置。

/**
 * 是否使用本地 mock 数据源。
 * - false（默认）：上传 / 状态轮询 / 问答（SSE）走真实后端（见 src/api/）；
 *   登录、文档权限和配额由服务端处理，阅读批注和会话展示保存在本机浏览器。
 * - true：全部走本地模拟，可脱离后端独立演示。
 *
 * 可通过环境变量覆盖：VITE_USE_MOCK_BACKEND=true 强制走 mock。
 */
export const USE_MOCK_BACKEND = import.meta.env.VITE_USE_MOCK_BACKEND === 'true'

/** 配额默认值（字节 / 个数）。 */
export const QUOTA = {
  user: { fileLimit: 50, storageLimit: 500 * 1024 * 1024 },
  guest: { fileLimit: 5, storageLimit: 50 * 1024 * 1024 },
} as const
