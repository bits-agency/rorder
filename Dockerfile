FROM node:24-slim AS base
WORKDIR /app

# Install dependencies cleanly, build Vite bundle, and remove devDependencies for runtime.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
ARG VITE_DEMO_MODE=false
ARG VITE_PLATFORM_HOST=roder.com.ng,www.roder.com.ng
ARG VITE_API_BASE_URL=
ENV VITE_DEMO_MODE=${VITE_DEMO_MODE}
ENV VITE_PLATFORM_HOST=${VITE_PLATFORM_HOST}
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV PORT=3001
ENV DATA_DIR=/data
ENV UPLOADS_DIR=/data/uploads

RUN mkdir -p /data /data/uploads && chown -R node:node /app /data

USER node

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/index.js"]

