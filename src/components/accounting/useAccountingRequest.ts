'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';

const KNOWN_ERRORS = ['ACCOUNT_IN_USE', 'CONFLICT', 'PERIOD_CLOSED', 'INVALID_ACCOUNT', 'VALIDATION_ERROR', 'FORBIDDEN'] as const;

/** Sends a JSON request to the accounting API and refreshes the page on success. */
export function useAccountingRequest() {
  const t = useTranslations('accounting.errors');
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function send(url: string, method: string, body?: unknown, onDone?: () => void) {
    setError(null);
    startTransition(async () => {
      const res = await fetch(url, {
        method,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      }).catch(() => null);
      if (!res?.ok) {
        const code = (await res?.json().catch(() => null))?.error?.code;
        setError(KNOWN_ERRORS.includes(code) ? t(code) : t('generic'));
        return;
      }
      onDone?.();
      router.refresh();
    });
  }

  return { send, error, pending };
}
