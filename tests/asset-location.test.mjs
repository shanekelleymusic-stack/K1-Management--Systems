import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium, webkit, devices } from 'playwright';

const fixture = [
  { id: 'stage', name: 'Test Stage', points: [[90,90],[290,90],[290,240],[90,240]] },
  { id: 'archived', name: 'Archived Test Zone', status: 'archived', points: [[360,90],[460,90],[460,240]] },
  { id: 'inactive', name: 'Inactive Test Zone', active: false },
];

for (const [name, engine, options] of [
  ['desktop Chromium', chromium, { viewport: { width: 1280, height: 900 } }],
  ['mobile WebKit', webkit, devices['iPhone 13']],
]) {
  test(`Add New Asset: active zones, map picker and new zone in ${name}`, { timeout: 45_000 }, async t => {
    const html = await readFile(new URL('../index.html', import.meta.url));
    const server = createServer((req, res) => {
      if (req.url !== '/') { res.writeHead(404).end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
    });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve, reject) => {
      server.close(err => err ? reject(err) : resolve());
      server.closeAllConnections();
    }));

    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await engine.launch();
    t.after(() => browser.close());
    const context = await browser.newContext(options);
    // No cloud calls, real accounts, external assets or shared records.
    await context.route('**/*', route => route.request().url() === origin + '/' ? route.continue() : route.abort());
    await context.addInitScript(zones => localStorage.setItem('k1_map_zones', JSON.stringify(zones)), fixture);
    const page = await context.newPage();
    await page.goto(origin);
    // Use the app's normal screen entry point even when the mobile menu is closed.
    await page.evaluate(() => go('assets'));
    await page.getByRole('button', { name: '＋ New Asset', exact: true }).click({ timeout: 5000 });
    const location = page.getByLabel('Area / Location', { exact: true });
    const choices = await location.locator('option').allTextContents();
    assert.equal(choices[0], 'Select a zone');
    assert.deepEqual(choices.slice(-2), ['NEW ZONE', 'MAP VIEW']);
    assert.equal(choices.filter(label => label === 'Test Stage').length, 1);
    assert.ok(!choices.includes('Archived Test Zone'));
    assert.ok(!choices.includes('Inactive Test Zone'));
    await page.locator('#aId').fill('CI-ASSET-01');
    await page.locator('#aName').fill('CI-only asset');
    await location.selectOption({ label: 'MAP VIEW' });
    const map = page.getByRole('dialog', { name: 'Select a Zone on the Map' });
    await map.waitFor({ timeout: 5000 });
    assert.equal(await map.getByRole('button', { name: 'Archived Test Zone' }).count(), 0);
    await map.getByRole('button', { name: 'Test Stage', exact: true }).click({ timeout: 5000 });
    assert.equal(await location.inputValue(), 'zone:stage');
    assert.equal(await page.locator('#aName').inputValue(), 'CI-only asset');
    await page.getByRole('button', { name: 'Save Asset', exact: true }).click();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('k1_assets')).find(a => a.id === 'CI-ASSET-01'));
    assert.equal(saved?.location, 'Test Stage');

    await page.getByRole('button', { name: '＋ New Asset', exact: true }).click();
    page.once('dialog', dialog => dialog.accept('CI-only new zone'));
    await location.selectOption({ label: 'NEW ZONE' });
    assert.match(await location.inputValue(), /^zone:LOC-/);
    assert.equal(await location.locator('option:checked').textContent(), 'CI-only new zone');
    await page.reload();
    await page.evaluate(() => go('assets'));
    await page.getByRole('button', { name: '＋ New Asset', exact: true }).click();
    assert.equal(await location.locator('option').filter({ hasText: 'CI-only new zone' }).count(), 1);
  });
}
