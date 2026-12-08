'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Button } from '@/components/ui/Button';
import type { SignatureCanvasHandle } from '@/components/ui/SignatureCanvas';
import { formatDate } from '@/lib/format-date';

// Code-split the canvas component — HTMLCanvasElement is client-side only.
// This keeps the main JS bundle under the 200 KB gzip budget.
const SignatureCanvas = dynamic(() => import('@/components/ui/SignatureCanvas'), {
  ssr: false,
  loading: () => (
    <div className="w-full h-[120px] border border-slate-300 rounded-lg bg-white flex items-center justify-center">
      <span className="text-sm text-slate-400">Loading signature pad…</span>
    </div>
  ),
});

interface ContractPreview {
  startDate: string;
  endDate: string;
  monthlyRent: number;
  unitLabel: string;
  propertyName: string;
  propertyAddress: string;
  tenantName: string;
}

type DocumentKind = 'contract' | 'check_in' | 'check_out';

const DOCUMENT_TITLES: Record<DocumentKind, string> = {
  contract:  'Sign Your Contract',
  check_in:  'Sign the Check-in Inventory',
  check_out: 'Sign the Check-out Inventory',
};

type PageState = 'loading' | 'ready' | 'signing' | 'signed' | 'expired' | 'already_signed' | 'error';

interface Props {
  token: string;
}

export default function SignPageClient({ token }: Props) {
  const [state, setState] = useState<PageState>('loading');
  const [contract, setContract] = useState<ContractPreview | null>(null);
  const [documentLink, setDocumentLink] = useState<string | null>(null);
  const [documentKind, setDocumentKind] = useState<DocumentKind>('contract');
  const [receipt, setReceipt] = useState<{ signedAt: string; documentSha256: string | null } | null>(null);
  const [typedName, setTypedName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [hasDrawn, setHasDrawn] = useState(false);
  const [activeTab, setActiveTab] = useState<'type' | 'draw'>('type');
  const canvasHandle = useRef<SignatureCanvasHandle>(null);

  // Load contract preview
  useEffect(() => {
    (async () => {
      const res = await fetch(`/api/sign/${token}`);
      if (res.status === 404) { setState('expired'); return; }
      if (!res.ok) { setState('error'); return; }
      const data = await res.json();
      setContract(data.contract);
      setDocumentLink(data.documentLink ?? null);
      if (data.documentKind in DOCUMENT_TITLES) setDocumentKind(data.documentKind);
      setState('ready');
    })();
  }, [token]);

  function getSignatureDataUrl(): string | null {
    if (activeTab === 'type') {
      if (!typedName.trim()) return null;
      // Render typed name onto an offscreen canvas
      const canvas = document.createElement('canvas');
      canvas.width = 400; canvas.height = 100;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 400, 100);
      ctx.fillStyle = '#1e293b';
      ctx.font = 'italic 40px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(typedName.trim().slice(0, 40), 200, 50);
      return canvas.toDataURL('image/png');
    } else {
      if (!hasDrawn) return null;
      return canvasHandle.current?.getDataUrl() ?? null;
    }
  }

  async function handleSubmit() {
    const sigDataUrl = getSignatureDataUrl();
    if (!sigDataUrl) { setErrorMsg('Please provide a signature.'); return; }

    setState('signing');
    const res = await fetch(`/api/sign/${token}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        signature_image_base64: sigDataUrl,
        typed_name: typedName || 'drawn',
      }),
    });

    if (res.status === 409) { setState('already_signed'); return; }
    if (res.status === 404) { setState('expired'); return; }
    if (!res.ok) { setState('error'); setErrorMsg('Submission failed. Please try again.'); return; }

    const data = await res.json();
    setReceipt({ signedAt: data.signedAt, documentSha256: data.documentSha256 ?? null });
    setState('signed');
  }

  if (state === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <p className="text-slate-500">Loading contract…</p>
      </div>
    );
  }

  if (state === 'expired') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center space-y-3">
          <h1 className="text-xl font-semibold text-slate-900">Link Expired</h1>
          <p className="text-slate-500">This signature link has expired or is no longer valid.</p>
        </div>
      </div>
    );
  }

  if (state === 'already_signed') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center space-y-3">
          <h1 className="text-xl font-semibold text-slate-900">Already Signed</h1>
          <p className="text-slate-500">This contract has already been signed.</p>
        </div>
      </div>
    );
  }

  if (state === 'signed') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-green-100 flex items-center justify-center mx-auto">
            <svg className="w-8 h-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>
          <h1 className="text-xl font-semibold text-slate-900">Contract Signed</h1>
          <p className="text-slate-500">Your signature has been recorded. Thank you!</p>
          {receipt && (
            <dl className="mx-auto max-w-md text-left text-xs text-slate-600 bg-white border border-slate-200 rounded-lg p-3 space-y-1">
              <div><dt className="inline font-medium">Signed at (UTC): </dt><dd className="inline">{receipt.signedAt}</dd></div>
              {receipt.documentSha256 && (
                <div><dt className="font-medium">Document SHA-256:</dt><dd className="font-mono break-all">{receipt.documentSha256}</dd></div>
              )}
            </dl>
          )}
          {documentLink && (
            <a href={documentLink} target="_blank" rel="noopener noreferrer" className="inline-block text-sm text-brand-700 underline">
              Download the signed document (PDF)
            </a>
          )}
        </div>
      </div>
    );
  }

  if (state === 'error') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="text-center space-y-3">
          <h1 className="text-xl font-semibold text-red-700">Something went wrong</h1>
          <p className="text-slate-500">{errorMsg || 'Please try again or contact your landlord.'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="max-w-lg mx-auto space-y-6">
        {/* Header */}
        <div className="text-center">
          <div className="h-8 w-8 rounded-lg bg-brand-600 flex items-center justify-center mx-auto mb-3">
            <span className="text-white text-xs font-bold" aria-hidden="true">P</span>
          </div>
          <h1 className="text-xl font-semibold text-slate-900">{DOCUMENT_TITLES[documentKind]}</h1>
          <p className="text-sm text-slate-500 mt-1">Review the details below and provide your signature.</p>
        </div>

        {/* Contract summary */}
        {contract && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-2 text-sm">
            <h2 className="font-semibold text-slate-900 mb-3">Contract Summary</h2>
            <div className="grid grid-cols-2 gap-1 text-slate-700">
              <span className="text-slate-500">Tenant:</span><span>{contract.tenantName}</span>
              <span className="text-slate-500">Property:</span><span>{contract.propertyName}</span>
              <span className="text-slate-500">Unit:</span><span>{contract.unitLabel}</span>
              <span className="text-slate-500">Address:</span><span>{contract.propertyAddress}</span>
              <span className="text-slate-500">Period:</span><span>{formatDate(contract.startDate)} — {formatDate(contract.endDate)}</span>
              <span className="text-slate-500">Monthly Rent:</span><span className="font-medium">S/ {contract.monthlyRent}</span>
            </div>
            {documentLink && (
              <a href={documentLink} target="_blank" rel="noopener noreferrer" className="inline-block pt-2 text-brand-700 underline">
                Read the full document (PDF) before signing
              </a>
            )}
          </div>
        )}

        {/* Signature pad */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="font-semibold text-slate-900">Your Signature</h2>

          {/* Tabs */}
          <div className="flex border-b border-slate-200" role="tablist">
            <button
              role="tab"
              aria-selected={activeTab === 'type'}
              onClick={() => setActiveTab('type')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${activeTab === 'type' ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            >
              Type
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'draw'}
              onClick={() => setActiveTab('draw')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${activeTab === 'draw' ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
            >
              Draw
            </button>
          </div>

          {activeTab === 'type' ? (
            <div>
              <label htmlFor="typed-name" className="block text-sm text-slate-600 mb-2">Type your full legal name</label>
              <input
                id="typed-name"
                type="text"
                value={typedName}
                onChange={e => setTypedName(e.target.value)}
                placeholder="Your full name"
                className="w-full border border-slate-300 rounded-lg px-3 py-2 text-slate-900 text-lg italic font-serif focus:outline-none focus:ring-2 focus:ring-brand-500"
                style={{ fontFamily: 'Georgia, serif', fontStyle: 'italic' }}
              />
            </div>
          ) : (
            <div>
              <p className="text-sm text-slate-600 mb-2">Draw your signature in the box below</p>
              {/* SignatureCanvas is lazy-loaded (ssr:false) to keep the main JS chunk under 200 KB gz */}
              <SignatureCanvas ref={canvasHandle} onDrawn={setHasDrawn} />
              <button
                onClick={() => canvasHandle.current?.clear()}
                className="mt-1 text-xs text-slate-500 hover:text-slate-700 underline"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {/* Consent + submit */}
        <div className="space-y-3">
          {errorMsg && (
            <p className="text-sm text-red-600" role="alert">{errorMsg}</p>
          )}
          <Button
            onClick={handleSubmit}
            disabled={state === 'signing'}
            className="w-full"
          >
            {state === 'signing' ? 'Submitting…' : 'I Agree — Sign Contract'}
          </Button>
          <p className="text-xs text-center text-slate-400">
            By clicking &ldquo;I Agree&rdquo;, you acknowledge that this electronic signature is binding.
            This is not a legally-qualified eIDAS/ESIGN-certified signature.
          </p>
        </div>
      </div>
    </div>
  );
}
