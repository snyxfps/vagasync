const swaggerUi = require('swagger-ui-express');
const swaggerJsdoc = require('swagger-jsdoc');
const path = require('path');

module.exports = function configurarSwagger(app) {
  const swaggerOptions = {
    definition: {
      openapi: '3.0.0',
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
        }
      },
      info: {
        title: 'VagaSync - Estacionamentos API',
        version: '1.0.0',
        description: 'API responsável pelo gerenciamento dos estacionamentos do VagaSync'
      }
    },
    apis: [path.join(__dirname, 'endpoints.js')]
  };

  app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(swaggerJsdoc(swaggerOptions))
  );

};
