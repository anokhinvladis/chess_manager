import puppeteer from 'puppeteer-core';
const b = await puppeteer.connect({ browserURL: 'http://localhost:9333', defaultViewport: { width: 1200, height: 850 } });
const p = await b.newPage();
p.on('pageerror', (e) => console.log('PAGEERR', e.message));
p.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text()));
await p.goto('http://localhost:5199/');
await p.waitForFunction(() => document.getElementById('engineState').textContent.includes('готов'), { timeout: 20000 });
console.log('engine:', await p.$eval('#engineState', (e) => e.textContent));
const click = async (sq) => { const h = await p.$(`[data-sq="${sq}"]`); const r = await h.boundingBox(); await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); };
await click('e2'); await click('e4');
await p.waitForFunction(() => document.querySelectorAll('#moves .m').length >= 2, { timeout: 15000 });
await new Promise((r) => setTimeout(r, 1500));
console.log('moves:', await p.$eval('#moves', (e) => e.innerText.replace(/\n/g, ' ')));
console.log('feed:', await p.$eval('#feed', (e) => e.innerText));
console.log('opening:', await p.$eval('#openingName', (e) => e.textContent));
// blunder test: free mode
await p.click('[data-mode="free"]');
await click('f2'); await click('f3'); await new Promise((r) => setTimeout(r, 2500));
await click('e7'); await click('e5'); await new Promise((r) => setTimeout(r, 2500));
await click('g2'); await click('g4'); await new Promise((r) => setTimeout(r, 3000));
console.log('free feed:', await p.$eval('#feed', (e) => e.innerText));
await p.screenshot({ path: 'scripts/shot.png' });
// book mode
await p.click('[data-mode="book"]');
await p.click('.op'); await p.click('#bkTrain'); await new Promise((r) => setTimeout(r, 1500));
await click('e2'); await click('e4'); await new Promise((r) => setTimeout(r, 1500));
await click('g1'); await click('f3'); await new Promise((r) => setTimeout(r, 1500));
console.log('book feed:', await p.$eval('#feed', (e) => e.innerText));
await b.close();
