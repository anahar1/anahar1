// Résumé PDF, still pictures for browsers without WebGL, and the share card.
//   npm run build && node tools/pictures.cjs
// Needs Playwright with Chromium.
const { chromium } = require("playwright");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const root = path.join(__dirname, "..");
const site = path.join(root, "public");
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

(async () => {
  const server = http
    .createServer((q, r) => {
      const f = path.join(site, decodeURIComponent(new URL(q.url, "http://x").pathname).replace(/\/$/, "/index.html"));
      if (!f.startsWith(site) || !fs.existsSync(f)) return r.writeHead(404).end();
      r.writeHead(200, { "content-type": types[path.extname(f)] ?? "application/octet-stream" }).end(
        fs.readFileSync(f),
      );
    })
    .listen(0);
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });

  const doc = await browser.newPage();
  await doc.goto(`file://${path.join(root, "content/resume.html")}`);
  await doc.evaluate(() => document.fonts.ready);
  await doc.pdf({
    path: path.join(site, "Anish-Nahar-Resume.pdf"),
    preferCSSPageSize: true,
    printBackground: true,
    tagged: true,
  });

  const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(url);
  const stages = await page.$$(".stage");
  for (const s of stages) {
    await s.scrollIntoViewIfNeeded();
    await page.waitForFunction((el) => el.classList.contains("ready"), s);
    await page.waitForTimeout(700);
    const { data, file } = await s.evaluate((el) => ({
      data: el.querySelector("canvas").toDataURL("image/webp", 0.84),
      file: el.dataset.poster,
    }));
    fs.writeFileSync(path.join(site, file), Buffer.from(data.split(",")[1], "base64"));
  }
  await page.setViewportSize({ width: 1200, height: 630 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.addStyleTag({ content: ".top nav{display:none!important}.hero{min-height:0!important}" });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(site, "assets/card.jpg"), quality: 86, type: "jpeg" });
  await browser.close();
  server.close();
  console.log(`${stages.length} pictures, résumé and card written`);
})();
