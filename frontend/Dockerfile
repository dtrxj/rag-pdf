# 前端：Node 22 构建，nginx 托管静态资源并反代 /api（含 SSE 流式转发）。
FROM node:22-slim AS build

WORKDIR /app
COPY package.json package-lock.json* ./
# 使用淘宝国内镜像源安装依赖，避免裸连 npmjs.org 慢速/卡死。
RUN npm ci --no-fund --no-audit
COPY . .
RUN npm run build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
ENV TRUSTED_PROXY_CIDR=127.0.0.1/32 NGINX_ENVSUBST_FILTER=^TRUSTED_PROXY_CIDR$
COPY nginx.conf /etc/nginx/templates/default.conf.template
EXPOSE 80
