FROM node:26-bookworm-slim

WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci

COPY tsconfig.base.json ./
COPY common ./common
COPY apps/api ./apps/api
COPY tools/copy-api-assets.mjs ./tools/copy-api-assets.mjs

RUN npm run build:api

EXPOSE 3000

CMD ["npm", "run", "start:api"]
