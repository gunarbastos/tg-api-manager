FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS node
FROM rust:1.100.1-bookworm@sha256:ee8a3230f0354f37138a93947f3e75893448215e160623e125340aa2da114b1d
COPY --from=node /usr/local/ /usr/local/
RUN apt-get update && apt-get install --no-install-recommends -y libwebkit2gtk-4.1-dev libgtk-3-dev libssl-dev libcurl4-openssl-dev libkrb5-dev libdbus-1-dev librsvg2-dev && rm -rf /var/lib/apt/lists/*
WORKDIR /src
