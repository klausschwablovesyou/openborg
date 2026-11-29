FROM node:24-trixie-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY apps ./apps
COPY infrastructure/agent-image/chromium-seccomp.json infrastructure/agent-image/LICENSE.seccomp infrastructure/agent-image/NOTICE.md ./infrastructure/agent-image/
RUN npm run build && npm prune --omit=dev

FROM node:24-trixie-slim
WORKDIR /app
COPY --from=build /app /app
USER node
CMD ["node", "--disable-warning=ExperimentalWarning", "apps/control/api.ts"]
