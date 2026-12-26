# Runs the web build that the "Deploy Web" job in .github/workflows/ci.yml uploads with `railway up`.
FROM node:24.24.0-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8444
# An archive, because `railway up` leaves out node_modules folders. ADD unpacks it.
ADD --chown=node:node output.tar.gz .output/
USER node
EXPOSE 8444
CMD ["node", ".output/server/index.mjs"]
