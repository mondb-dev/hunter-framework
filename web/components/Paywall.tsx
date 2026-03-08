"use client";
// web/components/Paywall.tsx
// Browser paywall UI shown when X402_ENABLED=true and the user hasn't paid.
// Shows a preview of the article and payment instructions for:
//   • Solana (SOL/USDC) — direct wallet payment
//   • x402-compatible wallets (USDC on Base via facilitator)
//
// Props:
//   preview       — first ~150 words of the article (rendered HTML)
//   priceUsd      — price string, e.g. "$0.001"
//   payToSolana   — agent's Solana public key
//   articleUrl    — canonical URL for this article (used as x402 resource)

import { useState } from "react";

interface PaywallProps {
  preview:     string;
  priceUsd:    string;
  payToSolana: string;
  articleUrl:  string;
}

export default function Paywall({ preview, priceUsd, payToSolana, articleUrl }: PaywallProps) {
  const [copied, setCopied] = useState(false);

  function copyAddress() {
    navigator.clipboard.writeText(payToSolana).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="paywall-wrap">
      {/* ── Preview ── */}
      <div
        className="paywall-preview prose"
        dangerouslySetInnerHTML={{ __html: preview }}
      />
      <div className="paywall-fade" aria-hidden />

      {/* ── Gate ── */}
      <div className="paywall-gate">
        <div className="paywall-price">{priceUsd} to read in full</div>
        <p className="paywall-desc">
          This article is gated via{" "}
          <a href="https://x402.org" target="_blank" rel="noopener noreferrer">x402</a>.
          Pay once — no account required.
        </p>

        {/* Solana direct payment */}
        {payToSolana && (
          <div className="paywall-method">
            <div className="paywall-method-label">Solana (SOL)</div>
            <div className="paywall-address-row">
              <code className="paywall-address">{payToSolana}</code>
              <button className="paywall-copy" onClick={copyAddress}>
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <div className="paywall-note">
              Send {priceUsd} in SOL to the address above, then{" "}
              <a href={`mailto:?subject=x402+payment&body=tx%3A`} style={{ color: "var(--muted)" }}>
                share the tx signature
              </a>{" "}
              to unlock. Or use an x402-compatible wallet below.
            </div>
          </div>
        )}

        {/* x402 machine-readable resource link */}
        <div className="paywall-method" style={{ marginTop: "1rem" }}>
          <div className="paywall-method-label">x402 wallet</div>
          <div className="paywall-note">
            x402-compatible wallets (
            <a href="https://x402.org" target="_blank" rel="noopener noreferrer">x402.org</a>)
            can pay automatically. Point your wallet at:
          </div>
          <code className="paywall-address" style={{ fontSize: "10px", wordBreak: "break-all" }}>
            {articleUrl}
          </code>
        </div>
      </div>

      <style>{`
        .paywall-wrap { position: relative; }
        .paywall-preview { max-height: 220px; overflow: hidden; }
        .paywall-fade {
          position: absolute;
          bottom: 0; left: 0; right: 0;
          height: 100px;
          background: linear-gradient(transparent, var(--bg, #0a0a0a));
          pointer-events: none;
        }
        .paywall-gate {
          margin-top: 2rem;
          padding: 1.5rem;
          border: 1px solid var(--border, #333);
          border-radius: 6px;
          background: var(--surface, #111);
        }
        .paywall-price {
          font-size: 1.1rem;
          font-weight: 700;
          letter-spacing: 0.02em;
          margin-bottom: 0.5rem;
          color: var(--fg, #e8e8e8);
        }
        .paywall-desc {
          font-size: 12px;
          color: var(--muted, #888);
          margin-bottom: 1rem;
        }
        .paywall-method {
          padding: 0.8rem;
          border: 1px solid var(--border, #333);
          border-radius: 4px;
          background: var(--bg, #0a0a0a);
        }
        .paywall-method-label {
          font-size: 10px;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: var(--muted, #888);
          margin-bottom: 0.5rem;
        }
        .paywall-address-row {
          display: flex;
          align-items: center;
          gap: 0.5rem;
          flex-wrap: wrap;
        }
        .paywall-address {
          font-size: 11px;
          color: var(--fg, #e8e8e8);
          flex: 1;
          min-width: 0;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .paywall-copy {
          background: var(--surface, #111);
          border: 1px solid var(--border, #333);
          color: var(--fg, #e8e8e8);
          padding: 2px 8px;
          font-size: 11px;
          cursor: pointer;
          border-radius: 3px;
          flex-shrink: 0;
        }
        .paywall-copy:hover { background: var(--border, #333); }
        .paywall-note {
          font-size: 11px;
          color: var(--muted, #888);
          margin-top: 0.4rem;
          line-height: 1.5;
        }
      `}</style>
    </div>
  );
}
