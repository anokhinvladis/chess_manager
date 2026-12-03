import puppeteer from 'puppeteer-core';
const b = await puppeteer.connect({ browserURL: 'http://localhost:9334' });
const p = await b.newPage(); const errs = [];
p.on('pageerror', (e) => errs.push(e.message));
for (const [name, vp] of [['d1', { width: 1440, height: 800 }], ['d2', { width: 1280, height: 640 }], ['m1', { width: 390, height: 780, isMobile: true, hasTouch: true }]]) {
  await p.setViewport(vp); await p.goto('http://localhost:5199/'); await new Promise((r) => setTimeout(r, 1500));
  console.log(name, await p.evaluate(() => [document.documentElement.scrollHeight, innerHeight, document.documentElement.scrollWidth, innerWidth]));
  await p.screenshot({ path: `scripts/${name}.png` });
}
await p.setViewport({ width: 1440, height: 800 }); await p.reload(); await new Promise((r) => setTimeout(r, 800));
await p.click('#btnSettings'); await new Promise((r) => setTimeout(r, 300)); await p.screenshot({ path: 'scripts/d3.png' });
console.log(errs); await p.close(); b.disconnect();
