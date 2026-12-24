FROM node:24.24.0-bookworm-slim AS build
WORKDIR /app
RUN npm install -g pnpm@12.11.2
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/web/package.json apps/web/package.json
COPY apps/api/package.json apps/api/package.json
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY apps/web apps/web
# Optional source map upload to PostHog (modules/source-maps.ts). Railway passes service variables as
# build arguments; they stay in this stage.
ARG HOG_HOST=https://eu.posthog.com
ARG HOG_PROJECT_ID
ARG HOG_PERSONAL_API_KEY
ARG RAILWAY_GIT_COMMIT_SHA
RUN pnpm exec vp run build:web

FROM node:24.24.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8444
COPY --from=build --chown=node:node /app/apps/web/.output .output
USER node
EXPOSE 8444
CMD ["node", ".output/server/index.mjs"]
