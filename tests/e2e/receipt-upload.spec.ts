import { test, expect } from '@playwright/test';
import { signInAs } from './fixtures/session';

const ONE_PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test('staff uploads a receipt and sees it in the tray', async ({ page }) => {
  await signInAs(page, 'admin');
  await page.goto('/dashboard/finance/receipts');

  const rows = page.getByRole('button', { name: /run ocr|ejecutar ocr/i });
  const before = await rows.count();

  await page.locator('#receipt-file').setInputFiles({ name: 'boleta.png', mimeType: 'image/png', buffer: ONE_PIXEL_PNG });
  await page.getByRole('button', { name: /upload receipt|subir comprobante/i }).click();

  await expect(page.getByRole('status').filter({ hasText: /uploaded|subido/i })).toBeVisible();
  await expect(rows).toHaveCount(before + 1);
});
