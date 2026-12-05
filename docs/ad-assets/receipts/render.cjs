// Renders every ad in generator.html to a PNG at its upload size, into this folder.
//
//   node docs/ad-assets/receipts/render.cjs            # all fifteen
//   node docs/ad-assets/receipts/render.cjs walls      # one ad, three sizes
//
// Needs Playwright with Chromium (`npm i -g playwright && npx playwright install chromium`).
// Without it, the chromium one-liner in README.md renders a single ad.

const path = require('node:path');
const { chromium } = require('playwright');

const ADS = ['receipts', 'walls', 'map', 'offer', 'sale'];
const SIZES = { sq: [1080, 1080], tall: [1080, 1350], wide: [1200, 628] };

(async () => {
  const only = process.argv[2];
  const ads = only ? ADS.filter((a) => a === only) : ADS;
  if (ads.length === 0) throw new Error(`Unknown ad "${only}". One of: ${ADS.join(', ')}`);

  const browser = await chromium.launch();
  for (const ad of ads) {
    for (const [size, [width, height]] of Object.entries(SIZES)) {
      // Scale 1: the platforms ask for these exact pixel sizes.
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      await page.goto(`file://${path.join(__dirname, 'generator.html')}#${ad}-${size}`);
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(200);
      const out = path.join(__dirname, `${ad}-${width}x${height}.png`);
      await page.screenshot({ path: out });
      await page.close();
      console.log(out);
    }
  }
  await browser.close();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
