FROM oven/bun:1.5.0 AS build
WORKDIR /work
COPY package.json bun.lock tsconfig.json ./
RUN bun install --frozen-lockfile
COPY src/ src/
COPY deploy/bge/index.ts deploy/bge/
COPY deploy/discord/projection.ts deploy/discord/
RUN bun test src && bun run build

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssh-client \
    && apt-get clean && useradd --create-home alexandria
COPY --from=build /work/bin/ /usr/local/bin/
USER alexandria
ENTRYPOINT ["/usr/local/bin/alexandria"]
CMD ["--help"]
