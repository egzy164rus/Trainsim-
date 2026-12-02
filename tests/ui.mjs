import { chromium } from '@playwright/test';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1024, height: 600 }, hasTouch: true });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('#menuScreen:not(.hidden)', { timeout: 45000 });

// garage modal
await page.locator('#menuScreen [data-action="garage"]').click();
await page.waitForTimeout(400);
const buses = await page.locator('.bus-card').count();

console.log('GARAGE', { buses, locked: await page.locator('.bus-card.locked').count() });
await page.locator('[data-bus]').first().click();
await page.waitForTimeout(1200);

// settings
await page.locator('#menuScreen [data-action="settings"]').click();
await page.waitForTimeout(300);
await page.locator('[data-setting="quality"]').selectOption('low');
await page.locator('[data-setting="volume"]').fill('0.2');
await page.locator('[data-setting="leftHanded"]').check();
await page.locator('#modalContent [data-action="close-modal"]').last().dispatchEvent('click');
const saved = await page.evaluate(() => localStorage.getItem('get-driver-settings-v1'));
console.log('SETTINGS_SAVED', saved);

await page.locator('.menu-buttons [data-action="start"]').click();
await page.waitForSelector('#hud:not(.hidden)', { timeout: 8000 });
await page.waitForTimeout(1000);

const click = async (sel) => { await page.locator(sel).click(); await page.waitForTimeout(450); };
const state = () => page.evaluate(() => { const g = window.__GAME__; return { doors: g.bus.doorsOpen, parking: g.bus.parkingBrake, electrical: g.bus.electricalOn, poles: g.bus.polesOn, dewired: g.bus.dewired, wipers: g.bus.wipersOn, camera: g.cameraMode ?? null, toast: document.querySelector('#toast').textContent }; });
const seq = {};
await click('[data-hud="doors"]'); seq.doors = await state();
await click('[data-hud="parking"]'); seq.parking = await state();
await click('[data-hud="power"]'); seq.power = await state();
await click('[data-hud="wipers"]'); seq.wipers = await state();
await click('[data-hud="lights"]'); seq.lights = await state();
await click('[data-hud="camera"]'); seq.camera = await state();
await click('[data-hud="horn"]'); seq.horn = await state();
await click('[data-hud="poles"]'); seq.poles = await state();
console.log('HUD_ACTIONS', JSON.stringify(seq, null, 0));

// pedals multitouch via real pointer events
const pedalBox = await page.locator('#throttlePedal').boundingBox();
const wheelBox = await page.locator('#steeringWheel').boundingBox();
await page.evaluate(() => { const g = window.__GAME__; g.bus.parkingBrake = false; g.bus.doorsOpen = false; g.bus.electricalOn = true; g.bus.polesOn = true; g.bus.dewired = false; });
await page.mouse.move(pedalBox.x + pedalBox.width / 2, pedalBox.y + pedalBox.height / 2);
await page.mouse.down();
await page.evaluate(() => { window.__steer = null; });
// second pointer for steering using touchscreen
await page.touchscreen.tap(wheelBox.x + wheelBox.width - 20, wheelBox.y + wheelBox.height / 2).catch(() => {});
await page.waitForTimeout(1600);
const drive = await page.evaluate(() => ({ throttle: window.__GAME__.ui.input.throttle, speed: window.__GAME__.bus.speed }));
await page.mouse.up();
await page.waitForTimeout(300);
console.log('PEDAL_HOLD', JSON.stringify(drive), 'released:', await page.evaluate(() => window.__GAME__.ui.input.throttle));

// pause/resume and env
await page.keyboard.press('Escape');
await page.waitForSelector('#pauseScreen:not(.hidden)');
await page.locator('[data-env="season"]').selectOption('autumn');
await page.locator('[data-env="weather"]').selectOption('rain');
await page.locator('.pause-main').click();
await page.waitForTimeout(800);
console.log('ENV', await page.evaluate(() => ({ season: window.__GAME__.environment.season, weather: window.__GAME__.environment.weather, state: window.__GAME__.state, time: document.querySelector('#hudTime').textContent })));

// gamepad
await page.evaluate(() => {
  const pad = { axes: [0.8, 0, 0, 0], buttons: Array.from({ length: 8 }, (_, i) => ({ pressed: i === 7, value: i === 7 ? 1 : 0 })), connected: true, index: 0, id: 'mock', mapping: 'standard', timestamp: 0 };
  navigator.getGamepads = () => [null, pad];
});
await page.waitForTimeout(1200);
console.log('GAMEPAD', await page.evaluate(() => ({ steer: window.__GAME__.ui.input.steer, throttle: window.__GAME__.ui.input.throttle, speed: window.__GAME__.bus.speed })));

// fps measurement clean
const fps = await page.evaluate(() => new Promise(resolve => { let n = 0; const start = performance.now(); const step = () => { n++; if (performance.now() - start < 3000) requestAnimationFrame(step); else resolve(Math.round(n / 3)); }; requestAnimationFrame(step); }));
console.log('FPS_LOW_QUALITY', fps);
console.log('QUALITY', await page.evaluate(() => ({ dpr: window.__GAME__.renderer.getPixelRatio(), shadows: window.__GAME__.renderer.shadowMap.enabled })));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
