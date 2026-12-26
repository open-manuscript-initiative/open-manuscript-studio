FROM rust:1.94-bookworm AS texlab
RUN cargo install --locked --git https://github.com/latex-lsp/texlab.git --rev 45c3ced6790b508a12a2aab1938e58023173017e texlab

FROM rust:1.85-bookworm AS rust
RUN rustup component add rust-src rust-analyzer && cp -a "$(rustc --print sysroot)" /opt/rust

FROM golang:1.26-bookworm AS golang
RUN go install golang.org/x/tools/gopls@v0.21.1

FROM mcr.microsoft.com/dotnet/sdk:10.0 AS dotnet
RUN dotnet tool install --tool-path /opt/ps PowerShell --version 7.6.11

FROM julia:1.10-bookworm AS julia
FROM node:24-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends gcc g++ clangd \
    openjdk-17-jdk-headless php-cli ruby bash python3 r-base-core lua5.4 libicu72 libgssapi-krb5-2 libssl3 \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global typescript@5.9.3 typescript-language-server@4.3.4 bash-language-server@5.8.1 \
    && npm install --prefix /opt/omi esbuild@0.28.2 react@19.2.8 react-dom@19.2.8
COPY project-lsp/package*.json /opt/omi/project-lsp/
RUN npm ci --prefix /opt/omi/project-lsp --omit=dev --ignore-scripts --no-audit --no-fund
COPY project-lsp/compiler/*.java project-lsp/compiler/*.cs project-lsp/compiler/*.mjs /opt/omi/project-lsp/compiler/
COPY project-lsp/includeSql.mjs project-lsp/rename.mjs project-lsp/observe.mjs project-lsp/packages.mjs project-lsp/resolve.mjs project-lsp/type-rules.mjs project-lsp/sql.mjs project-lsp/semantic.mjs project-lsp/compiler.mjs project-lsp/server.mjs project-lsp/languages.mjs project-lsp/index.mjs /opt/omi/project-lsp/
COPY --from=rust /opt/rust /opt/rust
COPY --from=julia /usr/local/julia /usr/local/julia
COPY --from=golang /usr/local/go /usr/local/go
COPY --from=golang /go/bin/gopls /usr/local/bin/gopls
COPY --from=dotnet /usr/share/dotnet /usr/share/dotnet
COPY --from=dotnet /opt/ps /opt/ps
ENV PATH="/opt/rust/bin:/usr/local/julia/bin:/usr/local/go/bin:/usr/share/dotnet:/opt/ps:/opt/omi/node_modules/.bin:${PATH}" \
    HOME=/tmp JULIA_NUM_THREADS=1 CARGO_NET_OFFLINE=true CARGO_BUILD_JOBS=2 RAYON_NUM_THREADS=2 OPENBLAS_NUM_THREADS=1 \
    NODE_PATH=/opt/omi/node_modules DOTNET_ROOT=/usr/share/dotnet DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 \
    POWERSHELL_TELEMETRY_OPTOUT=1 POWERSHELL_UPDATECHECK=Off \
    GOMAXPROCS=2 GOTOOLCHAIN=local GOWORK=off CGO_ENABLED=0 GOPROXY=off GOSUMDB=off GOCACHE=/tmp/go-build
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    texlive-latex-extra texlive-xetex texlive-luatex texlive-pictures texlive-fonts-recommended \
    texlive-lang-european texlive-lang-german texlive-bibtex-extra biber lmodern \
    && rm -rf /var/lib/apt/lists/*
COPY --from=texlab /usr/local/cargo/bin/texlab /usr/local/bin/texlab
RUN texlab --version && pdflatex --version && lualatex --version && xelatex --version
COPY guest.mjs latex.mjs privateArchive.mjs importNames.mjs import-script.mjs import-sql.mjs observeImports.mjs rename.mjs runners.mjs lsp.mjs servers.json /opt/omi/
RUN node /opt/omi/project-lsp/compiler/build.mjs
WORKDIR /work
USER 10001:10001
RUN dotnet --list-sdks && pwsh --version && javac -version && go version && gopls version && esbuild --version
# The one-shot guest parses a single snapshot before running the interpreter.
# Keep background optimization of the large Tree-sitter grammars out of the
# 1 GiB job budget. These flags apply only to the guest, not to user programs.
ENTRYPOINT ["node", "--no-wasm-tier-up", "--wasm-num-compilation-tasks=1", "/opt/omi/guest.mjs"]
