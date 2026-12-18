'use strict';
const { defineConfig } = require('@playwright/test');

// Só o modo Electron do Playwright: nenhum navegador é baixado ou usado.
module.exports = defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
});
