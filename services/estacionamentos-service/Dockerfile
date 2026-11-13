FROM node:26-alpine

WORKDIR /app

COPY services/estacionamentos-service/package*.json ./

RUN npm ci --omit=dev

COPY services/estacionamentos-service/index.js ./services/estacionamentos-service/index.js
COPY services/shared ./services/shared

EXPOSE 3001

CMD ["node", "services/estacionamentos-service/index.js"]