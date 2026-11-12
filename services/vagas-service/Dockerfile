FROM node:26-alpine

WORKDIR /app

COPY services/vagas-service/package*.json ./

RUN npm ci --omit=dev

COPY services/vagas-service/index.js ./
COPY services/shared /shared

EXPOSE 3002

CMD ["node", "index.js"]