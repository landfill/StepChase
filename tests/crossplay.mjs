import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { chromium } from 'playwright-core';
import stages from '../src/data/stages.json' with { type: 'json' };

// Opt in explicitly. These are real public rooms on the shared v1 lobby.
const standalone = process.env.STEPCHASE_URL;
assert(standalone, 'Set STEPCHASE_URL to the standalone deployment you intend to test');
const street = new URL('/games/stepchase?q=low&npc=0', process.env.STREET_URL || 'https://artstreet.life');
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--enable-unsafe-swiftshader'],
});
const stage = stages.find(s => s.id === 1);
const errors = [];

async function lobby(isStreet, name) {
  const page = await browser.newPage({ viewport: { width: 920, height: 620 }, deviceScaleFactor: 0.65 });
  page.setDefaultTimeout(45000);
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', res => {
    if (new URL(res.url()).pathname === '/api/turn') console.log(name, 'TURN HTTP', res.status());
  });
  await page.goto(isStreet ? street.href : standalone, { waitUntil: 'domcontentloaded' });
  if (isStreet) {
    await page.waitForSelector('#street[data-ready="1"]');
    await page.click('#cabinet');
  }
  await page.click('[data-mode="online_p2p"]');
  await page.waitForSelector('[data-action="create-online-room"]:enabled');
  await page.fill('#online-nick-input', name);
  return page;
}

async function climb(page) {
  // Older builds also use .num for ping, so identify the stage counter by its denominator.
  const counter = page.locator('.hud-pill .num').filter({ hasText: '/' + stage.targetSteps });
  const before = await counter.textContent();
  const hint = await page.getAttribute('[data-step-btn].hint-glow', 'data-step-btn');
  await page.keyboard.press(hint === 'straight' ? 'ArrowRight' : 'ArrowLeft');
  const after = (parseInt(before, 10) + 1) + '/' + stage.targetSteps;
  await counter.filter({ hasText: new RegExp('^' + after + '$') }).waitFor({ timeout: 15000 });
  return [before, after];
}

async function match(streetHosts) {
  const token = randomBytes(4).toString('hex');
  const hostName = 'QA-H-' + token, guestName = 'QA-G-' + token;
  const role = streetHosts ? 'p1' : 'p2';
  const site = streetHosts ? 'Scene-Stage' : 'StepChase';
  console.log('Host', site, role);
  const [host, guest] = await Promise.all([lobby(streetHosts, hostName), lobby(!streetHosts, guestName)]);
  const pages = [host, guest];
  try {
    await Promise.all(pages.map(page => page.waitForFunction(() =>
      Number(document.querySelector('#online-status-dot')?.textContent.match(/(\d+)명/)?.[1]) >= 2
    )));
    await host.click(`[data-host-role="${role}"]`);
    await host.click('[data-action="create-online-room"]');
    await host.waitForSelector('[data-action="cancel-online-room"]');
    const room = guest.locator('.room-item').filter({ hasText: hostName + '님의 방' });
    await room.locator('[data-join-room-id]').click();
    await Promise.all(pages.map((page, i) =>
      page.locator('.hud-root .hud-pill').filter({ hasText: i ? hostName : guestName }).waitFor()
    ));
    // The next authoritative snapshot must not replace the guest's role with the host's.
    const guestRole = role === 'p1' ? '선두 P2' : '추격자 P1';
    await guest.locator('.banner-toast').filter({ hasText: guestRole }).waitFor({ timeout: 12000 });
    console.log('Steps (host, guest)', await Promise.all(pages.map(climb)));
    await Promise.all(pages.map(page => page.waitForSelector('.result-status', { timeout: 90000 })));
    const { baseGold, baseStone } = stage.rewards;
    for (const [index, page] of pages.entries()) {
      const won = index === 0 ? role === 'p2' : role === 'p1';
      const status = await page.textContent('.result-status');
      assert.match(status, won ? /대전 승리/ : /대전 패배/);
      const { gold, stones } = await page.evaluate(() => JSON.parse(localStorage.getItem('stepchase_save_v1')));
      assert.equal(gold, 150 + Math.round(baseGold * (won ? 1.15 : 0.45)));
      assert.equal(stones, 3 + (won ? Math.max(2, baseStone) : 1));
      console.log(index ? 'Guest' : 'Host', status, { gold, stones });
    }
    assert.deepEqual(errors, []);
  } finally {
    await Promise.all(pages.map(page => page.close()));
  }
}

try {
  await match(false);
  await match(true);
} finally {
  await browser.close();
}
