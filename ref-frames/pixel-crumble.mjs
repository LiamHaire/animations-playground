// Usage: node ref-frames/pixel-crumble.mjs [aspect 16:9|1:1|9:16]
// Steps the Pixel crumble clock to a few times and writes a contact sheet to ref-frames/pixel-crumble.png.
import { chromium } from "playwright-core";

const aspect = process.argv[2] ?? "16:9";
const times = [910, 1050, 1400, 1800, 2200, 3600];
const base = process.env.BASE_URL ?? "http://localhost:3002";

const browser = await chromium.launch({ executablePath: process.env.LOCALAPPDATA + "/ms-playwright/chromium-1248/chrome-win64/chrome.exe" });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 1 });
await page.goto(`${base}/#/`);
await page.evaluate(() => document.fonts.ready);
if (aspect !== "16:9") await page.getByRole("button", { name: aspect, exact: true }).click();
const stage = page.locator("section", { hasText: "Pixel crumble" }).first().locator("[data-stage]");
await stage.scrollIntoViewIfNeeded();
await page.waitForTimeout(800);

const pause = () => stage.evaluate((el) => {
  const c = el.querySelector("canvas");
  const a = c.getAnimations()[0];
  a.pause();
  return a.effect.getComputedTiming().endTime;
});
const end = await pause();
console.log("clock duration", Math.round(end), "ms");

const shots = [];
for (const t of times) {
  await stage.evaluate((el, time) => { el.querySelector("canvas").getAnimations()[0].currentTime = time; }, t);
  await page.waitForTimeout(120);
  shots.push(await stage.screenshot({ type: "png" }));
}
// Contact sheet: render the PNGs into a grid in the page itself.
const sheet = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
await sheet.setContent(`<body style="margin:0;background:#000;display:grid;grid-template-columns:repeat(2,1fr);gap:4px">${shots
  .map((s, i) => `<figure style="margin:0;position:relative"><img style="width:100%;display:block" src="data:image/png;base64,${s.toString("base64")}"><figcaption style="position:absolute;left:6px;top:4px;color:#0f0;font:12px monospace">${times[i]}ms</figcaption></figure>`)
  .join("")}</body>`);
await sheet.screenshot({ path: "ref-frames/pixel-crumble.png", fullPage: true });
await browser.close();
