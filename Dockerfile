FROM oven/bun:1.5.0 AS build
WORKDIR /work
COPY package.json bun.lock tsconfig.json ./
RUN bun install --frozen-lockfile
COPY src/ src/
COPY xmcp.config.ts vercel.ts ./
COPY scripts/generate-mcp.sh scripts/
RUN bun run test && bun compile src/server.ts --outfile /work/server

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssh-client \
    && apt-get clean && useradd --create-home alexandria
COPY --from=build /work/server /usr/local/bin/alexandria-server
USER alexandria
ENV ALEXANDRIA_BIND=0.0.0.0
EXPOSE 8787
ENTRYPOINT ["/usr/local/bin/alexandria-server"]
