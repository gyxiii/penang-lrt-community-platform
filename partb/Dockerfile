FROM node:24-alpine

WORKDIR /app

# No npm dependencies: node:sqlite and node:crypto are built in.
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

ENV NODE_ENV=production
ENV PORT=8100

RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 8100
CMD ["node", "--no-warnings", "server.js"]
