import { chromium } from '@playwright/test';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch: true });
const errors = [];
page.on('pageerror', (error) => { errors.push(`pageerror: ${error.message}`); console.log('PAGEERROR', error.message); });
page.on('console', (message) => { if (message.type() === 'error') { errors.push(`console: ${message.text()}`); console.log('CONSOLE', message.text()); } });
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('#menuScreen:not(.hidden)', { timeout: 45000 });
await page.locator('.menu-buttons [data-action="start"]').click();
await page.waitForSelector('#hud:not(.hidden)', { timeout: 8000 });

async function teleportToStop(index) {
  await page.evaluate((i) => {
    const game = window.__GAME__;
    const stop = game.world.stops[i];
    const inbound = game.shift.leg === 'inbound';
    const frame = game.world.getRouteFrame(stop.t + (inbound ? game.world.reverseOffset : 0));
    game.bus.reset(frame.position, frame.heading, frame.lateral);
    game.bus.setPassengerVisualCount(game.shift.passengers);
    game.bus.parkingBrake = false;
    game.bus.electricalOn = true;
    game.bus.polesOn = true;
    game.bus.dewired = false;
    game.bus.airPressure = 0.84;
  }, index);
}

async function serveCurrentStop() {
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const game = window.__GAME__;
    if (!game.bus.doorsOpen) game.bus.toggleDoors();
  });
  await page.waitForFunction(() => !window.__GAME__.boarding, null, { timeout: 15000 });
  await page.waitForTimeout(300);
}

const legs = [];
for (let i = 0; i < 10; i++) {
  await teleportToStop(i);
  await serveCurrentStop();
  legs.push(await page.evaluate(() => ({ served: window.__GAME__.shift.served, leg: window.__GAME__.shift.leg, next: window.__GAME__.shift.nextStop, legLabel: document.querySelector('#nextStop').textContent })));
  console.log('OUTBOUND', JSON.stringify(legs.at(-1)));
}
for (let i = 9; i >= 1; i--) {
  await teleportToStop(i);
  await serveCurrentStop();
  console.log('INBOUND', JSON.stringify(await page.evaluate(() => ({ served: window.__GAME__.shift.served, leg: window.__GAME__.shift.leg, next: window.__GAME__.shift.nextStop, nextStop: document.querySelector('#nextStop').textContent, distance: document.querySelector('#stopDistance').textContent }))));
}
await page.evaluate(() => window.__GAME__.bus.toggleDoors());
await page.waitForTimeout(800);

// travel lock checks: throttle must not move bus with parking brake / doors open / no power
const locks = await page.evaluate(async () => {
  const game = window.__GAME__;
  const res = {};
  const measure = () => new Promise((resolve) => setTimeout(() => resolve(game.bus.speed), 700));
  game.bus.doorsOpen = false; game.bus.parkingBrake = true;
  game.ui.input.throttle = 1; res.parking = await measure(); game.ui.input.throttle = 0;
  game.bus.parkingBrake = false; game.bus.doorsOpen = true;
  game.ui.input.throttle = 1; res.doors = await measure(); game.ui.input.throttle = 0;
  game.bus.doorsOpen = false; game.bus.electricalOn = false;
  game.ui.input.throttle = 1; res.noPower = await measure(); game.ui.input.throttle = 0;
  game.bus.electricalOn = true; game.bus.dewired = true;
  game.ui.input.throttle = 1; res.dewired = await measure();
  game.ui.input.throttle = 0;
  game.bus.dewired = false;
  game.bus.parkingBrake = false;
  game.ui.input.throttle = 0.45; res.free = await measure(); game.ui.input.throttle = 0;
  game.ui.input.brake = 1; const s0 = game.bus.speed; await new Promise(r => setTimeout(r, 1600)); res.stopped = game.bus.speed; res.brakedFrom = s0; game.ui.input.brake = 0;
  return res;
});
console.log('LOCKS', JSON.stringify(locks));

// drive to depot and finish
await page.evaluate(() => {
  const game = window.__GAME__;
  game.bus.reset(game.world.depotPosition.clone(), 0, game.world.getRouteFrame(0.955).lateral);
  game.bus.parkingBrake = false;
  game.bus.electricalOn = true;
  game.bus.polesOn = true;
  game.bus.dewired = false;
  game.bus.airPressure = 0.84;
});
await page.waitForTimeout(400);
await page.keyboard.down('KeyS');
await page.waitForSelector('#summaryScreen:not(.hidden)', { timeout: 12000 }).catch(() => {});
await page.keyboard.up('KeyS');
console.log('SUMMARY_STATE', await page.evaluate(() => ({ state: window.__GAME__.state, hud: document.querySelector('#summaryScreen').className, grade: document.querySelector('#summaryGrade')?.textContent, stats: document.querySelector('#summaryStats')?.innerText.replace(/\n/g, ' | '), ledger: document.querySelector('#summaryLedger')?.innerText.split('\n').slice(0, 6).join(' / '), money: window.__GAME__.career.money })));
await page.screenshot({ path: 'summary.png' });

// restart and verify reset
await page.locator('.summary-actions [data-action="start"]').click();
await page.waitForSelector('#hud:not(.hidden)', { timeout: 6000 });
console.log('RESTART', await page.evaluate(() => ({ state: window.__GAME__.state, served: window.__GAME__.shift.served, leg: window.__GAME__.shift.leg, fares: window.__GAME__.shift.fares.length, passengers: window.__GAME__.shift.passengers, nextStop: document.querySelector('#nextStop').textContent })));

// mobile landscape screenshots & multitouch
const mobile = await browser.newPage({ viewport: { width: 900, height: 414 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
mobile.on('pageerror', (e) => console.log('MOBILE_PAGEERROR', e.message));
await mobile.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await mobile.waitForSelector('#menuScreen:not(.hidden)', { timeout: 45000 });
await mobile.screenshot({ path: 'mobile-menu.png' });
await mobile.locator('.menu-buttons [data-action="start"]').click();
await mobile.waitForSelector('#hud:not(.hidden)', { timeout: 8000 });
await mobile.waitForTimeout(1200);
const multi = await mobile.evaluate(async () => {
  const game = window.__GAME__;
  game.bus.parkingBrake = false;
  const throttle = game.ui.input;
  throttle.throttle = 1;
  throttle.steer = 0.5;
  await new Promise((r) => setTimeout(r, 1500));
  const res = { speed: game.bus.speed, steer: game.bus.steer, wheel: document.querySelector('.steering-zone')?.className };
  throttle.throttle = 0;
  throttle.steer = 0;
  return res;
});
console.log('MULTI_INPUT', JSON.stringify(multi));
await mobile.screenshot({ path: 'mobile-hud.png' });
console.log('SW', await page.evaluate(async () => { const regs = await navigator.serviceWorker.getRegistrations(); return regs.length; }));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
