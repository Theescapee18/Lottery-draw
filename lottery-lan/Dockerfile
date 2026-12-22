FROM node:24-bookworm-slim AS build
WORKDIR /app/product
COPY product/package*.json ./
RUN npm ci --no-audit --no-fund
COPY product/ ./
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=8888 HOST=0.0.0.0 LOTTERY_DB=/app/server/data/lottery.sqlite
WORKDIR /app/server
COPY server/package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
WORKDIR /app
COPY server/ ./server/
COPY launcher.cjs LICENSE ./
COPY --from=build /app/product/dist ./product/dist
RUN mkdir -p server/data && chown -R node:node /app
USER node
EXPOSE 8888
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:8888/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server/index.js"]
