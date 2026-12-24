FROM rust:1.85-bookworm AS rust
RUN rustup component add rust-src rust-analyzer && cp -a "$(rustc --print sysroot)" /opt/rust

FROM julia:1.10-bookworm AS julia
FROM node:24-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends gcc g++ clangd \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global typescript@5.9.3 typescript-language-server@4.3.4
COPY --from=rust /opt/rust /opt/rust
COPY --from=julia /usr/local/julia /usr/local/julia
ENV PATH="/opt/rust/bin:/usr/local/julia/bin:${PATH}" HOME=/tmp JULIA_NUM_THREADS=1 CARGO_NET_OFFLINE=true \
    CARGO_BUILD_JOBS=2 RAYON_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1
COPY guest.mjs lsp.mjs servers.json /opt/omi/
WORKDIR /work
USER 10001:10001
ENTRYPOINT ["node", "/opt/omi/guest.mjs"]
