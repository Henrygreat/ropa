# syntax=docker/dockerfile:1

FROM node:20-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl

COPY package.json package-lock.json* ./
COPY prisma ./prisma
RUN npm ci

COPY index.html vite.config.ts tsconfig.json tsconfig.server.json tailwind.config.js postcss.config.js ./
COPY src ./src
COPY server ./server
COPY worker ./worker

RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl wget ffmpeg font-dejavu

ENV NODE_ENV=production
ENV PORT=8080
ENV UPLOAD_DIR=/var/lib/rupa/uploads
# Ensures single-container Coolify Dockerfile deployments still process durable PublishJobs.
# docker-compose.yml overrides this to false on `web` because the dedicated `worker` service runs.
ENV ENABLE_EMBEDDED_WORKER=true

COPY package.json package-lock.json* ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npx prisma generate && mkdir -p /var/lib/rupa/uploads

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/readyz || exit 1

CMD ["node", "dist-server/server/index.js"]
