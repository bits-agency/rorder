FROM node:24-slim AS base
WORKDIR /app

# Install dependencies cleanly, build Vite bundle, and remove devDependencies for runtime.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
ENV PORT=3001
ENV DATA_DIR=/data
ENV UPLOADS_DIR=/data/uploads

RUN mkdir -p /data /data/uploads

EXPOSE 3001

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3001) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/index.js"]

