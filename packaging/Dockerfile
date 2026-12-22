FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS deps
WORKDIR /app
COPY package*.json .npmrc ./
RUN npm ci --omit=dev --ignore-scripts --no-audit
FROM node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214
WORKDIR /app
RUN install -m 700 -o node -g node -d /var/lib/tgam
COPY --from=deps /app/node_modules node_modules
COPY package.json ./
COPY dist dist
COPY tgam-script common/engine/target/release/tgam-script
USER node
CMD ["node","dist/api/apps/api/src/production.js"]
