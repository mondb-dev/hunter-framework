import fs from "fs";
import path from "path";
import matter from "gray-matter";
import { remark } from "remark";
import remarkHtml from "remark-html";
import { DATA_ROOT } from "./dataRoot";

export interface Article {
  slug: string;
  date: string;
  title: string;
  axis: string;
  content: string;
  contentHtml: string;
  previewHtml: string;   // first ~150 words for paywall preview
  arweaveUrl?: string;
  moltbookUrl?: string;
  gated: boolean;        // true when X402_ENABLED=true
}

const ARTICLES_DIR  = path.join(DATA_ROOT, "articles");
const ARWEAVE_LOG   = path.join(DATA_ROOT, "state", "arweave_log.json");

const GATED = process.env.X402_ENABLED === "true";

function coerceDate(d: unknown, fallback: string): string {
  if (!d) return fallback;
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return String(d).slice(0, 10);
}

function buildArweaveIndex(): Map<string, string> {
  const index = new Map<string, string>();
  try {
    const log = JSON.parse(fs.readFileSync(ARWEAVE_LOG, "utf-8"));
    for (const entry of (log.uploads ?? [])) {
      if (entry.type === "article" && entry.date && entry.gateway) {
        index.set(entry.date, entry.gateway);
      }
    }
  } catch { /* no log yet */ }
  return index;
}

/** Truncate markdown to approximately `wordLimit` words before converting to HTML. */
async function buildPreviewHtml(content: string, wordLimit = 150): Promise<string> {
  const words = content.split(/\s+/);
  const truncated = words.slice(0, wordLimit).join(" ") + (words.length > wordLimit ? " …" : "");
  const processed = await remark().use(remarkHtml).process(truncated);
  return processed.toString();
}

export function getAllArticles(): Article[] {
  if (!fs.existsSync(ARTICLES_DIR)) return [];
  const arweave = buildArweaveIndex();

  return fs
    .readdirSync(ARTICLES_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.md$/.test(f))
    .sort()
    .reverse() // newest first
    .map((filename) => {
      const slug = filename.replace(/\.md$/, "");
      const raw = fs.readFileSync(path.join(ARTICLES_DIR, filename), "utf-8");
      const { data, content } = matter(raw);
      const date = coerceDate(data.date, slug);
      return {
        slug,
        date,
        title: data.title ?? slug,
        axis: data.axis ?? "",
        content,
        contentHtml: "",
        previewHtml: "",
        arweaveUrl: arweave.get(date),
        moltbookUrl: data.moltbook ?? undefined,
        gated: GATED,
      };
    });
}

export async function getArticleBySlug(slug: string): Promise<Article | null> {
  const filePath = path.join(ARTICLES_DIR, `${slug}.md`);
  if (!fs.existsSync(filePath)) return null;

  const arweave = buildArweaveIndex();
  const raw = fs.readFileSync(filePath, "utf-8");
  const { data, content } = matter(raw);
  const date = coerceDate(data.date, slug);

  const [processed, preview] = await Promise.all([
    remark().use(remarkHtml).process(content),
    buildPreviewHtml(content),
  ]);

  return {
    slug,
    date,
    title: data.title ?? slug,
    axis: data.axis ?? "",
    content,
    contentHtml: processed.toString(),
    previewHtml: preview,
    arweaveUrl: arweave.get(date),
    moltbookUrl: data.moltbook ?? undefined,
    gated: GATED,
  };
}
