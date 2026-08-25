FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps/server/package.json apps/server/package.json
COPY packages/mcp/package.json packages/mcp/package.json
RUN pnpm install --frozen-lockfile
COPY apps apps
COPY packages packages
RUN pnpm --filter @gymko/server build

FROM node:22-bookworm-slim
ENV NODE_ENV=production DATABASE_PATH=/data/gymko.db PORT=3000
WORKDIR /app
RUN groupadd -r gymko && useradd -r -g gymko gymko && mkdir /data && chown gymko:gymko /data && corepack enable
COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=build /app/apps/server/package.json apps/server/package.json
COPY --from=build /app/apps/server/dist apps/server/dist
RUN pnpm install --prod --frozen-lockfile --filter @gymko/server
USER gymko
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:3000/health/ready').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node","apps/server/dist/apps/server/src/main.js"]
