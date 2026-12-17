import { defineConfig } from 'cypress';

export default defineConfig({
  e2e: {
    baseUrl: process.env.QA_BASE_URL || 'http://127.0.0.1:5199',
    specPattern: 'cypress/e2e/**/*.cy.js',
    supportFile: 'cypress/support/e2e.js',
    video: false,
    screenshotOnRunFailure: false,
    defaultCommandTimeout: 10000,
  },
});
