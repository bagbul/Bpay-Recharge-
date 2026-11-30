
import { chromium } from '/home/user/devtools/node_modules/playwright/index.mjs';
const [BASE, PW] = process.argv.slice(2);
const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }); const c = await b.newContext(); const p = await c.newPage();
await p.goto(BASE + '/staff-login'); await p.waitForSelector('#f:not([hidden])'); await p.fill('#pw', PW); await p.click('#go'); await p.waitForURL(/\/admin/); await p.waitForTimeout(800);
console.log(await p.evaluate(async () => { const fp = document.permissionsPolicy || document.featurePolicy; let gum = 'n/a'; try { await navigator.mediaDevices.getUserMedia({ audio: true }); gum = 'ok'; } catch (e) { gum = e.name + ': ' + e.message; } return { allows: fp ? fp.allowsFeature('microphone') : 'no api', gum }; }));
await b.close();
