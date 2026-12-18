import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = process.env.STEPCHASE_URL || 'http://localhost:4173';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--enable-unsafe-swiftshader'],
});
const errors = [];
async function open(options, flat = false) {
  const page = await browser.newPage(options);
  page.setDefaultTimeout(20000);
  page.on('pageerror', err => errors.push(err.message));
  if (flat) await page.addInitScript(() => {
    Object.defineProperty(window, 'WebGL2RenderingContext', { value: undefined });
  });
  await page.goto(url);
  return page;
}

try {
  const page = await open({ viewport: { width: 1080, height: 720 }, deviceScaleFactor: 0.65 });
  for (const role of ['p1', 'p2']) {
    await page.click(`[data-mode="campaign_${role}"]`);
    await page.click('[data-action="start-match"]');
    await page.waitForSelector(`.hud-root[data-role="${role}"] .tutorial-hud-card`);
    const score = page.locator('.altitude .num');
    const before = await score.textContent();
    const action = await page.locator('.hint-glow[data-step-btn]').getAttribute('data-step-btn');
    await page.keyboard.press(action === 'straight' ? 'ArrowRight' : 'ArrowLeft');
    await page.waitForFunction(prev => document.querySelector('.altitude .num')?.textContent !== prev, before);
    await page.keyboard.press('p');
    await page.click('[data-action="return-menu"]');
  }
  await page.click('[data-mode="versus_2p"]');
  await page.click('[data-stage-id="7"]');
  await page.click('[data-action="start-match"]');
  await page.waitForSelector('.hud-root[data-role="split"]');
  assert.equal(await page.locator('[data-player]').count(), 2);
  await page.keyboard.press('Escape');
  await page.click('[data-action="return-menu"]');
  await page.close();
  console.log('Campaigns, pause and split-screen passed');

  const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  const mobile = await open(phone);
  await mobile.tap('[data-action="start-match"]');
  await mobile.tap('.hint-glow[data-step-btn]');
  await mobile.tap('[data-action="toggle-pause"]');
  await mobile.tap('[data-action="resume"]');
  await mobile.waitForSelector('[data-action="resume"]', { state: 'hidden' });
  await mobile.close();
  console.log('Touch controls passed');

  const flat = await open(phone, true);
  for (let i = 0; i < 4; i++) await flat.tap('[data-dir].lit');
  assert.equal(await flat.textContent('[data-sky="score"]'), '4칸');
  await flat.keyboard.press('p');
  await flat.tap('[data-sky="resume"]');
  await flat.reload();
  assert.equal(await flat.textContent('[data-sky="best"]'), '최고 4칸');
  assert.equal(await flat.evaluate(() => localStorage.getItem('stepchase_save_v1')), null);
  console.log('WebGL2 fallback and separate high score passed');
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
