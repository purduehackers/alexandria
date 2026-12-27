FROM debian:trixie-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates clang curl libc6-dev make && \
    curl -fsSL --retry 3 https://raw.githubusercontent.com/anomalyco/blood/v0.0.23/tools/install/install.sh -o /tmp/install.sh && \
    echo "efcfc001edd1fe2ca77705a0efbed7b780ce7efc7516ed6d64ec13699e1c6fc3  /tmp/install.sh" | sha256sum -c - && \
    sh /tmp/install.sh --version 0.0.23
ENV PATH="/root/.blood/bin:${PATH}"
WORKDIR /src
COPY workspace.blood ./
COPY apps/ apps/
COPY pkg/ pkg/
COPY benchmarks/ benchmarks/
COPY examples/ examples/
RUN mkdir /out && blood check && blood test && \
    blood build cli.main -o /out/alexandria && \
    blood build worker.main -o /out/worker && \
    blood build server.main -o /out/server

FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates libpq5 libstdc++6 openssh-client && \
    useradd --create-home --uid 10001 alexandria
COPY --from=build /out/ /usr/local/bin/
COPY examples/discord/messages.json /examples/messages.json
USER alexandria
WORKDIR /home/alexandria
ENTRYPOINT ["/usr/local/bin/alexandria"]
CMD ["--help"]
