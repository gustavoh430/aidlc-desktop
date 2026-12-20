'use strict';
const { test, expect, _electron } = require('@playwright/test');
const path = require('node:path');

test('utilitário real com duas apps, ferramentas, queda na pausa e cancelamento', async () => {
  const app = await _electron.launch({ args: [path.join(__dirname, 'phase-fixture.js')] });
  try {
    const result = await app.evaluate(() => global.runFixture());
    expect(result.crash).toMatch(/processo da fase/);
    expect(result.cancel).toBe('cancelada');
    expect(result.closed).toBeGreaterThanOrEqual(2);
    expect(result.apps).toEqual(['org/api-pix', 'org/app-mobile']);
    expect(result.applied).toEqual([true, true]);
    expect(result.commands.sort()).toEqual([['npm test', 'api-pix'], ['npm test', 'app-mobile']]);
    expect(result.reads).toBeGreaterThan(0);
    expect(result.deltas).toBeGreaterThan(0);
    expect(result.active).toBe(0);
  } finally { await app.close(); }
});
