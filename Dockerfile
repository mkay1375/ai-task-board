FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json *.mjs ./
COPY public ./public
USER node
CMD ["node", "server.mjs"]
