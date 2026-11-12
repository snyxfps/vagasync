FROM node:26-alpine

WORKDIR /app

COPY services/estacionamentos-service/package*.json ./

RUN npm ci --omit=dev

COPY services/estacionamentos-service/index.js ./
COPY services/shared /shared

EXPOSE 3001

CMD ["node", "index.js"]