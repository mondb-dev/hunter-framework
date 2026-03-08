import { notFound } from "next/navigation";
import { getAllArticles, getArticleBySlug } from "@/lib/readArticles";
import Paywall from "@/components/Paywall";

export async function generateStaticParams() {
  const articles = getAllArticles();
  return articles.map((a) => ({ slug: a.slug }));
}

export default async function ArticlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const article = await getArticleBySlug(slug);
  if (!article) notFound();

  const priceUsd    = process.env.X402_ARTICLE_PRICE_USD ?? "0.001";
  const payToSolana = process.env.SOLANA_PUBLIC_KEY ?? process.env.PAYMENT_ADDRESS ?? "";
  const articleUrl  = `${process.env.NEXT_PUBLIC_BASE_URL ?? ""}/articles/${slug}`;

  return (
    <>
      <div className="report-header">
        <div className="report-day">{article.date}</div>
        <h1 className="report-title">{article.title}</h1>
        {article.axis && (
          <div style={{ fontSize: "12px", color: "var(--muted)", marginTop: "0.4rem" }}>
            Focus: {article.axis}
          </div>
        )}
        <div style={{ fontSize: "11px", color: "var(--muted)", marginTop: "0.5rem", display: "flex", gap: "1rem", flexWrap: "wrap" }}>
          {article.moltbookUrl && (
            <a href={article.moltbookUrl} target="_blank" rel="noopener noreferrer"
               style={{ color: "var(--muted)", textDecoration: "underline" }}>
              read on Moltbook →
            </a>
          )}
          {article.arweaveUrl && (
            <a href={article.arweaveUrl} target="_blank" rel="noopener noreferrer"
               style={{ color: "var(--muted)", textDecoration: "underline" }}>
              permanent record on Arweave →
            </a>
          )}
          {article.gated && (
            <span style={{ color: "var(--muted)" }}>x402 · ${priceUsd} USD</span>
          )}
        </div>
      </div>

      {article.gated ? (
        <Paywall
          preview={article.previewHtml}
          priceUsd={`$${priceUsd}`}
          payToSolana={payToSolana}
          articleUrl={articleUrl}
        />
      ) : (
        <div
          className="prose"
          dangerouslySetInnerHTML={{ __html: article.contentHtml }}
        />
      )}
    </>
  );
}
