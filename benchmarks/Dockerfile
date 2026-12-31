# check=skip=InvalidDefaultArgInFrom
# What bench:docker runs: see docker.js, which gives the versions of mise.toml, and `lib`, a folder with the
# packed library. The context is the root of the repository, of which .dockerignore leaves only what is copied here.
ARG NODE BUN DENO
FROM oven/bun:${BUN}-slim AS bun
FROM denoland/deno:bin-${DENO} AS deno

FROM node:${NODE}-slim
ARG PNPM
COPY --from=bun /usr/local/bin/bun /usr/local/bin/
COPY --from=deno /deno /usr/local/bin/
RUN npm install --global pnpm@${PNPM}

WORKDIR /app/benchmarks
COPY benchmarks/package.json benchmarks/pnpm-lock.yaml benchmarks/pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile --ignore-scripts

# The smoke test: if it fails, there is no image to time. The benchmarks then use what it installed.
COPY scripts/test-pack.mjs /app/scripts/
COPY --from=lib cbor-atoms.tgz /app/
RUN --network=none node /app/scripts/test-pack.mjs /app/cbor-atoms.tgz /app/project
RUN ln -sfn /app/project/node_modules/cbor-atoms node_modules/cbor-atoms

COPY benchmarks/ ./
