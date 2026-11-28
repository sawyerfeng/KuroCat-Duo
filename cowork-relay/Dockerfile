FROM node:22-alpine

WORKDIR /app

COPY server.mjs ./server.mjs

ENV HOST=0.0.0.0 \
    PORT=27423 \
    MAX_ROOMS=500 \
    MAX_CONNECTIONS=1000 \
    MAX_MSG_PER_SEC=90

EXPOSE 27423

USER node

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:27423/health >/dev/null 2>&1 || exit 1

CMD ["node", "/app/server.mjs"]
