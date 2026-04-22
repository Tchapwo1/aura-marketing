const serverless = require('serverless-http');
const app = require('../../server');

// Initialize the app handler
module.exports.handler = serverless(app);
