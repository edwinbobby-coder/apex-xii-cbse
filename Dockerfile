FROM node:24-alpine

# Install unzip & ca-certificates so CBSE ZIP bundles extract cleanly on Linux
RUN apk add --no-cache unzip ca-certificates

WORKDIR /app
COPY package.json server.mjs start.bat README.md ./
COPY lib ./lib
COPY scripts ./scripts
COPY public ./public
COPY data/catalog.json data/videos-cache.json ./data/

ENV NODE_ENV=production
ENV PUBLIC_MODE=true
ENV PORT=3012

EXPOSE 3012
CMD ["node", "--use-system-ca", "server.mjs"]
