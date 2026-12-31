FROM node:22-alpine
RUN apk add --no-cache openssl

ENV PORT=3000
ENV HOST=0.0.0.0
WORKDIR /app

COPY package.json package-lock.json ./
COPY extensions/bridge-points-customer-action/package.json extensions/bridge-points-customer-action/package.json
COPY extensions/bridge-points-customer-block/package.json extensions/bridge-points-customer-block/package.json
RUN npm ci --include=dev

COPY . .
# These build-only placeholders are not runtime secrets. Prisma generation does not connect.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build \
    DIRECT_URL=postgresql://build:build@localhost:5432/build npm run build:prod \
    && npm prune --omit=dev --ignore-scripts \
    && npm cache clean --force \
    && chown -R node:node /app

ENV NODE_ENV=production
USER node
EXPOSE 3000
CMD ["./node_modules/.bin/react-router-serve", "./build/server/index.js"]
