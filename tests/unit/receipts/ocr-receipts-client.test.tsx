import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import messages from '@/messages/es.json';
import type { ReceiptTrayItem } from '@/lib/receipts/queries';

vi.mock('@/app/actions/finance', () => ({ matchReceiptToPayment: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { OcrReceiptsClient } from '@/app/dashboard/finance/receipts/OcrReceiptsClient';

const receipt: ReceiptTrayItem = {
  id: 'r1',
  filePath: 'org/uploads/boleta.png',
  ocrStatus: 'extracted',
  ocrError: null,
  extractedAmount: '850.5',
  extractedDate: '2026-12-01',
  extractedVendor: 'Luz del Sur',
  confidence: '0.9',
  createdAt: new Date('2026-12-02T15:00:00Z'),
};

describe('OcrReceiptsClient', () => {
  it('renders a stored receipt with its extracted data', () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="es" messages={messages}>
        <OcrReceiptsClient receipts={[receipt]} pendingPayments={[]} />
      </NextIntlClientProvider>,
    );
    for (const text of ['boleta.png', '02/12/2026', '850.50', 'Luz del Sur', '90%']) expect(html).toContain(text);
  });
});
