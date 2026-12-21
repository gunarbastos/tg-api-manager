FROM node:26-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY tsconfig.base.json ./
COPY common ./common
COPY apps/web ./apps/web
COPY tools/swagger.mjs tools/swagger.mjs
COPY tools/release ./tools/release
COPY docs ./docs
COPY LICENSE CHANGELOG.md ./
RUN npm run docs:build

EXPOSE 5173

CMD ["npm", "run", "dev:web"]
