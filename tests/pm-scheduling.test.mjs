import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium, webkit, devices } from 'playwright';

const html = await readFile(new URL('../index.html', import.meta.url));
for (const [name, browserType, options] of [
  ['desktop Chromium', chromium, { viewport: { width: 1280, height: 900 } }],
  ['iPhone-profile WebKit', webkit, devices['iPhone 13']],
]) {
  test(`PM deep link and seasonal draft in ${name}`, { timeout: 45_000 }, async t => {
    const server = createServer((req, res) => {
      if (req.url !== '/') return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
    });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    }));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await browserType.launch();
    t.after(() => browser.close());
    const context = await browser.newContext(options);
    await context.route('**/*', route => route.request().url().split('#')[0] === origin + '/' ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(origin + '/#pm-schedule');
    for (const id of ['pmFrequency', 'pmStartMode', 'pmEndRule']) {
      const select = page.locator('#' + id);
      await select.waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await select.evaluate(el => el.tagName), 'SELECT');
    }
    const mode = page.locator('#pmStartMode');
    const seasonMonth = page.locator('#pmSeasonMonth');
    const seasonDay = page.locator('#pmSeasonDay');
    await page.locator('#pmStart').fill('2027-01-01');
    await page.locator('#pmFrequency').selectOption('Daily');
    await mode.selectOption('season');
    await seasonMonth.selectOption('10');
    await seasonDay.selectOption('15');
    await mode.selectOption('date');
    await mode.selectOption('season');
    assert.equal(await seasonMonth.inputValue(), '10', 'October must survive switching start modes');
    assert.equal(await seasonDay.inputValue(), '15', 'The day must survive switching start modes');
    // A draft preview never saves a schedule or generates work orders.
    await page.evaluate(() => k1PMPreviewCurrent());
    assert.match(await page.locator('#pmAdvancedPreview').textContent(), /2027-10-15/);
  });
}
