FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY backend/ backend/
COPY frontend/ frontend/
COPY scripts/ scripts/
COPY media/test/ media/test/
RUN npm run build \
    && bash scripts/generate-test-media.sh --experiment \
    && node scripts/prepare-public-catalog.mjs > /app/public-catalog.json \
    && npm prune --omit=dev --no-audit --no-fund

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 AVP_PUBLIC_HOST=1
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules/ node_modules/
COPY --from=build /app/dist/ dist/
COPY --from=build /app/frontend/index.html /app/frontend/styles.css frontend/
COPY --from=build /app/public-catalog.json frontend/video-catalog.json
COPY --from=build --chown=node:node /app/media/test/ media/test/
USER node
CMD ["node", "dist/backend/server.js"]
