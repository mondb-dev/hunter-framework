// web/middleware.ts
// x402 payment gating for /articles/* routes.
//
// Machine clients (AI agents, API consumers) that send a proper Accept header
// receive a 402 with x402 payment requirements when PAYMENT_ENABLED=true.
//
// Browser users pass through — the article page itself renders a paywall UI
// that shows a preview and payment instructions (see components/Paywall.tsx).
//
// Config (set in .env / Vercel env vars):
//   X402_ENABLED=true          — master switch (default: off)
//   X402_ARTICLE_PRICE_USD     — price per article in USD (default: "0.001")
//   SOLANA_PUBLIC_KEY          — recipient Solana address (your agent wallet)
//   X402_FACILITATOR_URL       — x402 facilitator (default: https://x402.org/facilitator)

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// x402-next paymentMiddleware — handles the 402 handshake, payment verification,
// and transparent pass-through for paying clients.
// See: https://github.com/coinbase/x402
let _paymentMiddleware: ((req: NextRequest) => Promise<NextResponse> | NextResponse) | null = null;

async function getPaymentMiddleware() {
  if (_paymentMiddleware !== null) return _paymentMiddleware;
  try {
    const { paymentMiddleware } = await import("x402-next");
    const payTo = process.env.SOLANA_PUBLIC_KEY || process.env.PAYMENT_ADDRESS || "";
    if (!payTo) {
      console.warn("[x402] No SOLANA_PUBLIC_KEY or PAYMENT_ADDRESS set — gating disabled");
      _paymentMiddleware = () => NextResponse.next();
      return _paymentMiddleware;
    }
    const priceUsd = process.env.X402_ARTICLE_PRICE_USD ?? "0.001";
    const facilitatorUrl = process.env.X402_FACILITATOR_URL ?? "https://x402.org/facilitator";

    _paymentMiddleware = paymentMiddleware(
      payTo,
      {
        // Gate every article slug — list page stays free
        "/articles/:path*": {
          price: `$${priceUsd}` as `$${number}`,
          network: "base-sepolia",   // EVM via x402-next facilitator
          config: {
            description: "AI agent belief article — pay to read in full",
          },
        },
      },
      { facilitatorUrl }
    );
  } catch (err) {
    console.error("[x402] Failed to initialize paymentMiddleware:", err);
    _paymentMiddleware = () => NextResponse.next();
  }
  return _paymentMiddleware!;
}

export async function middleware(request: NextRequest) {
  const x402Enabled = process.env.X402_ENABLED === "true";
  if (!x402Enabled) return NextResponse.next();

  // Let browser users pass through — the page renders its own paywall UI
  const accept = request.headers.get("accept") ?? "";
  const isBrowser = accept.includes("text/html");
  if (isBrowser) return NextResponse.next();

  // Machine clients: enforce x402
  const handler = await getPaymentMiddleware();
  return handler(request);
}

export const config = {
  // Run middleware on article slug pages only, not the list
  matcher: ["/articles/:path+"],
};
