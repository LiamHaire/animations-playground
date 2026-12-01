// Usage: node ref-frames/pixel-crumble-zoom.mjs [ms]  -> ref-frames/pixel-crumble-zoom.png (2x crop of the text)
import { chromium } from "playwright-core";
const t = Number(process.argv[2] ?? 1300);
const browser = await chromium.launch({ executablePath: process.env.LOCALAPPDATA + "/ms-playwright/chromium-1248/chrome-win64/chrome.exe" });
const page = await browser.newPage({ viewport: { width: 1500, height: 1000 }, deviceScaleFactor: 2 });
await page.goto("http://localhost:3002/#/");
await page.evaluate(() => document.fonts.ready);
const stage = page.locator("section", { hasText: "Pixel crumble" }).first().locator("[data-stage]");
await stage.scrollIntoViewIfNeeded();
await page.waitForTimeout(800);
await stage.evaluate((el, time) => { const a = el.querySelector("canvas").getAnimations()[0]; a.pause(); a.currentTime = time; }, t);
await page.waitForTimeout(150);
const box = await stage.boundingBox();
await page.screenshot({ path: "ref-frames/pixel-crumble-zoom.png", clip: { x: box.x + box.width * 0.15, y: box.y + box.height * 0.2, width: box.width * 0.4, height: box.height * 0.3 } });
await browser.close();
