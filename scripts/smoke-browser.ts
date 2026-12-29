import { chromium } from 'playwright-core';
import { getBrowserLaunchArgs, isPlaywrightAvailable } from '../server/browserAgent.ts';

async function runSmokeTest() {
  const info = isPlaywrightAvailable();
  console.log('[smoke:browser] Availability:', JSON.stringify(info));

  if (!info.available) {
    console.error(
      '[smoke:browser] FAIL: Headless Chromium executable is not available. ' +
        'Run "npm run playwright:install:deps" (Docker/root) or verify PLAYWRIGHT_BROWSERS_PATH.',
    );
    process.exit(1);
  }

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      executablePath: info.source === 'playwright' ? undefined : info.executablePath || undefined,
      args: getBrowserLaunchArgs(),
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();

    await page.setContent(
      '<!doctype html><html><head><title>Smoke Test</title></head><body><h1>Synthetic User Lab OK</h1></body></html>',
      { waitUntil: 'domcontentloaded' },
    );

    const heading = await page.locator('h1').textContent();
    const screenshot = await page.screenshot({ type: 'png' });

    if (heading?.trim() !== 'Synthetic User Lab OK') {
      throw new Error(`Unexpected heading text: "${heading}"`);
    }
    if (!screenshot || screenshot.length < 100) {
      throw new Error(`Unexpected screenshot size: ${screenshot?.length ?? 0} bytes`);
    }

    console.log(
      `[smoke:browser] PASS: Launched Chromium (${browser.version()}), rendered DOM ("${heading}"), captured PNG (${screenshot.length} bytes).`,
    );
    await context.close();
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

runSmokeTest().catch((err) => {
  console.error('[smoke:browser] FAIL:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
