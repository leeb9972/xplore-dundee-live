FROM node:24.24.0-alpine
WORKDIR /app
COPY package.json server.mjs parse.mjs stops.mjs areas.mjs areas.json trains.mjs signals.mjs railway.json ./
COPY public ./public
ENV HOST=0.0.0.0 PORT=4174
RUN mkdir /data && chown node /data
USER node
EXPOSE 4174
HEALTHCHECK --interval=60s --timeout=5s --start-period=5s CMD wget -qO /dev/null http://127.0.0.1:4174/healthz || exit 1
CMD ["node", "server.mjs"]
