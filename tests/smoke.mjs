import { chromium } from '@playwright/test';

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, hasTouch: true });
const errors = [];
page.on('pageerror', (error) => { errors.push(`pageerror: ${error.message}`); console.log('PAGEERROR', error.message); });
page.on('console', (message) => {
  if (message.type() === 'error') { errors.push(`console: ${message.text()}`); console.log('CONSOLE', message.text()); }
});
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('#menuScreen:not(.hidden)', { timeout: 45000 });
console.log('MENU', await page.locator('.hero-panel h1').innerText());
console.log('BUS', await page.locator('#menuBusName').innerText());
await page.locator('.menu-buttons [data-action="start"]').click();
await page.waitForTimeout(2000); console.log('AFTER_CLICK', await page.evaluate(() => ({state: window.__GAME__.state, hud: document.querySelector('#hud').className, menu: document.querySelector('#menuScreen').className}))); await page.waitForSelector('#hud:not(.hidden)', {timeout:5000});
await page.keyboard.press('KeyP');
await page.keyboard.down('KeyW');
await page.waitForTimeout(2500);
await page.keyboard.up('KeyW');
console.log('SPEED_AFTER_DRIVE', await page.locator('#speedValue').innerText());
console.log('POWER', await page.locator('#powerState').innerText());
console.log('AIR', await page.locator('#airValue').innerText());
const debug = await page.evaluate(() => {
  const game = window.__GAME__;
  return {
    powered: game.bus.powered,
    parking: game.bus.parkingBrake,
    doors: game.bus.doorsOpen,
    throttle: game.ui.input.throttle,
    speed: game.bus.speed,
    position: game.bus.root.position.toArray(),
    stops: game.world.stops.length,
    buildings: game.world.colliders.length,
  };
});
console.log('DEBUG', JSON.stringify(debug));
await page.evaluate(() => {
  const game = window.__GAME__;
  const frame = game.world.getRouteFrame(game.world.stops[0].t);
  game.bus.reset(frame.position, frame.heading, frame.lateral);
  game.bus.parkingBrake = false;
  game.shift.brakeHold = 1;
  game.shift.nextStop = 0;
  game.bus.toggleDoors();
});
await page.waitForTimeout(2000);
console.log('BOARDING_DEBUG', await page.evaluate(() => { const g=window.__GAME__; const n=g.world.nearestRoute(g.bus.root.position); const s=g.world.stops[g.shift.nextStop]; return {state:g.state, doors:g.bus.doorsOpen, speed:g.bus.speed, t:n.t, stopT:s.t, dist:((s.t-n.t+1)%1)*g.world.routeLength, boarding:g.boarding, served:g.shift.served, toast:document.querySelector('#toast').textContent}; }));
await page.waitForFunction(() => window.__GAME__.shift.served > 0, null, { timeout: 120000 }).catch(() => {});
const stopResult = await page.evaluate(() => {
  const game = window.__GAME__;
  return { served: game.shift.served, passengers: game.shift.passengers, money: game.shift.money };
});
console.log('STOP_RESULT', JSON.stringify(stopResult));
await page.keyboard.press('Escape');
await page.waitForSelector('#pauseScreen:not(.hidden)');
await page.locator('[data-env="season"]').selectOption('winter');
await page.locator('[data-env="weather"]').selectOption('snow');
await page.locator('.pause-main').click();
await page.waitForTimeout(1000);
await page.screenshot({ path: 'smoke-game.png' });
console.log('PERF', await page.evaluate(() => new Promise(resolve => { let n=0; const start=performance.now(); function f(){ n++; if(performance.now()-start<2000) requestAnimationFrame(f); else resolve({fps:n/2, calls:window.__GAME__.renderer.info.render.calls, triangles:window.__GAME__.renderer.info.render.triangles, programs:window.__GAME__.renderer.info.programs.length}); } requestAnimationFrame(f); })));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
if (errors.length) process.exit(2);
