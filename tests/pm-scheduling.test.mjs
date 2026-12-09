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
  test(`PM entry paths, draft rules and both completion calendars in ${name}`, { timeout: 45_000 }, async t => {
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
    const fixture = { id: 'CI-PM-01', title: 'CI completion window', sourceType: 'Asset Group',
      pmType: 'Time-Based', frequency: 'Daily', interval: 1, intervalUnit: 'day(s)',
      recurrence: { dailyMode: 'interval' }, start: '2027-10-30', startTime: '08:00',
      startMode: 'date', endRule: 'After occurrences', endCount: 1, endValue: '1',
      enabled: true, autoGenerate: false, completionTimeline: { mode: 'week' } };
    await context.addInitScript(schedule => {
      localStorage.setItem('k1_pm_schedules', JSON.stringify([schedule]));
      localStorage.setItem('k1_workorders', '[]');
    }, fixture);
    const page = await context.newPage();
    const field = key => page.locator('#pm' + key);
    const menu = async name => {
      const drawer = page.locator('#k1MainDrawer');
      const button = drawer.getByRole('button', { name });
      const toggle = page.getByRole('button', { name: 'Open K1 navigation' });
      if ((await toggle.isVisible()) && (await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
      await button.click({ timeout: 5000 });
    };
    await page.goto(origin + '/#pm-schedule');
    for (const key of ['Frequency', 'StartMode', 'EndRule']) {
      await field(key).waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await field(key).evaluate(el => el.tagName), 'SELECT');
    }
    await page.goto(origin + '/');
    await menu(/Work Orders/);
    await page.locator('#woTypePM').click();
    await page.locator('#woNewAction').click();
    await field('StartMode').waitFor({ state: 'visible', timeout: 5000 });
    await field('Start').fill('2027-01-01');
    await field('Frequency').selectOption('Daily');

    const mode = field('StartMode');
    await mode.selectOption('season');
    await field('SeasonMonth').selectOption('10');
    await field('SeasonDay').selectOption('15');
    await mode.selectOption('dependencies');
    await field('Prerequisites').selectOption(fixture.id);
    await mode.selectOption('date');
    await mode.selectOption('dependencies');
    assert.equal(await field('Prerequisites').inputValue(), fixture.id);
    await mode.selectOption('season');
    assert.equal(await field('SeasonMonth').inputValue(), '10');
    assert.equal(await field('SeasonDay').inputValue(), '15');

    const end = field('EndRule');
    await end.selectOption('After occurrences');
    await field('EndCount').fill('5');
    await end.selectOption('On date');
    await field('EndDate').fill('2028-01-15');
    await end.selectOption('No end date');
    await end.selectOption('On date');
    assert.equal(await field('EndDate').inputValue(), '2028-01-15');
    await end.selectOption('After occurrences');
    assert.equal(await field('EndCount').inputValue(), '5');
    await page.evaluate(() => k1PMPreviewCurrent());
    assert.match(await field('AdvancedPreview').textContent(), /2027-10-15/);

    // Both calendars show eight inclusive days, and opening the bar loads the saved schedule.
    const label = fixture.title + ' · 2027-10-30 to 2027-11-06';
    for (const [id, navigate] of [
      ['pmCalendar', async () => {}],
      ['calendarWorkspace', async () => menu(/Calendar/)],
    ]) {
      await navigate();
      const board = page.locator('#' + id);
      const month = board.getByLabel('Calendar month');
      await month.fill('2027-10');
      const segments = board.getByRole('button', { name: label, exact: true });
      assert.equal(await segments.count(), 8);
      await board.getByRole('button', { name: 'Next month' }).click();
      assert.equal(await month.inputValue(), '2027-11');
      assert.equal(await segments.count(), 7);
      await board.getByRole('button', { name: 'Previous month' }).click();
      await segments.first().click();
      assert.equal(await field('Number').inputValue(), fixture.id);
      assert.equal(await field('EndCount').inputValue(), '1');
      await field('StartMode').selectOption('season');
      assert.equal(await field('SeasonMonth').inputValue(), '1', 'Opening another record clears prior draft values');
      await field('StartMode').selectOption('dependencies');
      assert.deepEqual(await field('Prerequisites').evaluate(el => Array.from(el.selectedOptions)), []);
    }
  });
}
