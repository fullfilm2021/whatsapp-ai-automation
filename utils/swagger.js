/**
 * Swagger / OpenAPI 3.0 Documentation Setup
 */

const swaggerUi = require('swagger-ui-express');

const swaggerDocument = {
  openapi: '3.0.0',
  info: {
    title: 'WhatsApp REST API Platform',
    version: '1.0.0',
    description: 'Comprehensive WhatsApp REST API Engine built with Baileys, Node.js 22 & MySQL.'
  },
  servers: [
    { url: '/api/v1', description: 'API v1 Production Server' }
  ],
  components: {
    securitySchemes: {
      ApiKeyAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'x-api-key',
        description: '15-Character Alphanumeric API Key (e.g. AB8X91QW7K2M4ZT)'
      },
      BearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT'
      }
    }
  },
  security: [
    { ApiKeyAuth: [] },
    { BearerAuth: [] }
  ],
  paths: {
    '/auth/login': {
      post: {
        summary: 'Admin / User Login',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  username: { type: 'string', example: 'admin' },
                  password: { type: 'string', example: 'AdminPassword123!' }
                }
              }
            }
          }
        },
        responses: { 200: { description: 'Successful authentication' } }
      }
    },
    '/sessions': {
      get: { summary: 'List all WhatsApp sessions' },
      post: { summary: 'Create a new WhatsApp session' }
    },
    '/messages/send-text': {
      post: {
        summary: 'Send Text Message',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  sessionId: { type: 'string', example: 'sess_1234' },
                  to: { type: 'string', example: '15551234567' },
                  text: { type: 'string', example: 'Hello from WhatsApp REST API!' }
                }
              }
            }
          }
        },
        responses: { 200: { description: 'Message sent successfully' } }
      }
    }
  }
};

function setupSwagger(app) {
  app.use(['/swagger', '/api-docs/swagger'], swaggerUi.serve, swaggerUi.setup(swaggerDocument));
  app.get('/api-docs-json', (req, res) => res.json(swaggerDocument));
}

module.exports = setupSwagger;
