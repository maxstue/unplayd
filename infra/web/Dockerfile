# Runs the web build that the "Deploy Web" job in .github/workflows/ci.yml uploads with `railway up`.
# Like the api image: no shell, no package manager, not root.
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8444
# An archive, because `railway up` leaves out node_modules folders. ADD unpacks it.
# The files belong to root, so the running app cannot change its own code.
ADD --chown=0:0 output.tar.gz .output/
EXPOSE 8444
# The base image already starts node.
CMD [".output/server/index.mjs"]
