import sharp from "sharp";
import OpenAI from "openai";

// Finds product photos of a specific bottle of alcohol.
// Pipeline: category-aware query -> Bing (DuckDuckGo fallback) -> filter to alcohol
// sources/titles -> download + check it's a usable portrait image -> vision model
// picks the image that actually shows this bottle (or rejects them all).

export interface BottleQuery {
  name: string;
  producer?: string | null;
  category?: string | null;
  subcategory?: string | null;
  vintage?: number | string | null;
  smwsCode?: string | null;
}

export interface ImageCandidate {
  url: string;
  title: string;
  source: string;
  pageUrl?: string;
  score: number;
  verified?: boolean; // vision model confirmed it shows this bottle
}

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

// Liquor retailers, auction houses and wine/spirits databases: strong signal the image is a product shot
const LIQUOR_DOMAINS = [
  "danmurphys", "bws.com", "liquorland", "firstchoiceliquor", "vintagecellars", "nicks.com.au", "langtons",
  "winesellersdirect", "mybottleshop", "boozebud", "cellarit", "qualitywines", "winedirect", "wine.com",
  "vivino", "wine-searcher", "cellartracker", "winesearcher", "thewhiskyexchange", "masterofmalt", "whiskybase",
  "whiskyshop", "whisky.auction", "whiskyauctioneer", "scotchmalts", "drinksupermarket", "totalwine",
  "drizly", "reservebar", "caskers", "flaviar", "distiller", "laithwaites", "majestic", "nakedwines",
  "winestar", "cellarhand", "liquor", "wine", "whisky", "whiskey", "spirits", "cellar", "bottle", "vino", "vin",
];
const BLOCKED_DOMAINS = [
  "pinterest", "facebook", "instagram", "fbsbx", "tiktok", "twitter", "x.com", "reddit", "youtube",
  "shutterstock", "istockphoto", "alamy", "dreamstime", "gettyimages", "freepik", "stock.adobe", "123rf",
  "vecteezy", "depositphotos", "canva", "pngtree", "pngwing", "cleanpng", "etsy", "redbubble", "zazzle",
];
const BLOCKED_TERMS = [
  "vector", "clipart", "clip art", "illustration", "mockup", "mock-up", "template", "logo", "cartoon",
  "drawing", "icon", "label design", "wallpaper", "recipe", "cocktail recipe", "tattoo", "t-shirt", "shirt",
  "candle", "lamp", "gift basket", "hamper", "glass set", "decanter set", "map", "menu",
];
const ALCOHOL_TERMS = [
  "wine", "whisky", "whiskey", "scotch", "bourbon", "rye", "single malt", "malt", "gin", "vodka", "rum",
  "tequila", "mezcal", "brandy", "cognac", "armagnac", "liqueur", "port", "tawny", "muscat", "sherry",
  "champagne", "sparkling", "brut", "prosecco", "cava", "rose", "rosé", "shiraz", "syrah", "cabernet",
  "merlot", "pinot", "chardonnay", "sauvignon", "riesling", "semillon", "grenache", "tempranillo",
  "sangiovese", "malbec", "durif", "mataro", "mourvedre", "zinfandel", "viognier", "gris", "grigio",
  "vintage", "750ml", "700ml", "500ml", "375ml", "1l", "ml", "cl", "bottle", "abv", "alcohol", "distillery",
  "winery", "estate", "vineyard", "cellar", "liquor",
];

function norm(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

function tokens(s: string): string[] {
  return [...new Set(norm(s).split(/[^a-z0-9]+/).filter(t => t.length >= 3 || /^\d+$/.test(t)))];
}

function categoryTerm(q: BottleQuery): string {
  const cat = norm(q.category ?? "");
  const sub = norm(q.subcategory ?? "");
  if (cat === "wine") return "wine bottle";
  if (cat === "whisky") return sub.includes("bourbon") ? "bourbon bottle" : "whisky bottle";
  if (/(liqueur|gin|vodka|rum|tequila|brandy|cognac|port|sherry|mezcal)/.test(sub)) {
    return `${sub.match(/(liqueur|gin|vodka|rum|tequila|brandy|cognac|port|sherry|mezcal)/)![1]} bottle`;
  }
  return "bottle";
}

export function buildQuery(q: BottleQuery): string {
  const name = q.name.trim();
  const producer = (q.producer ?? "").trim();
  // Don't repeat the producer if the name already contains it
  const parts = [producer && !norm(name).includes(norm(producer)) ? producer : "", name];
  if (q.vintage && !name.includes(String(q.vintage))) parts.push(String(q.vintage));
  parts.push(categoryTerm(q));
  return parts.filter(Boolean).join(" ");
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; }
}

async function bingImages(query: string): Promise<Omit<ImageCandidate, "score">[]> {
  try {
    const qft = encodeURIComponent("+filterui:photo-photo+filterui:aspect-tall");
    const res = await fetch(
      `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&qft=${qft}&form=IRFLTR&first=1`,
      { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en-AU,en;q=0.9" }, signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) return [];
    const html = await res.text();
    const out: Omit<ImageCandidate, "score">[] = [];
    for (const m of html.matchAll(/class="iusc"[^>]*?\sm="([^"]+)"/g)) {
      try {
        const j = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
        if (j.murl) out.push({ url: j.murl, title: j.t ?? "", pageUrl: j.purl, source: hostOf(j.purl ?? j.murl) });
      } catch { /* skip malformed entry */ }
    }
    return out;
  } catch {
    return [];
  }
}

async function ddgImages(query: string): Promise<Omit<ImageCandidate, "score">[]> {
  try {
    const page = await fetch(`https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`, {
      headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000),
    });
    const vqd = (await page.text()).match(/vqd=([^&"']+)/)?.[1];
    if (!vqd) return [];
    const res = await fetch(
      `https://duckduckgo.com/i.js?q=${encodeURIComponent(query)}&o=json&p=1&s=0&u=bing&f=,,,,,&l=au-en&vqd=${vqd}`,
      { headers: { "User-Agent": UA, Referer: "https://duckduckgo.com/" }, signal: AbortSignal.timeout(8000) }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results ?? [])
      .filter((r: { image?: string }) => r.image)
      .map((r: { image: string; title?: string; url?: string }) => ({
        url: r.image, title: r.title ?? "", pageUrl: r.url, source: hostOf(r.url ?? r.image),
      }));
  } catch {
    return [];
  }
}

// Scores a result for how likely it is a product shot of this bottle. Returns -1 to reject.
function scoreCandidate(c: Omit<ImageCandidate, "score">, q: BottleQuery): number {
  const host = norm(c.source);
  const text = norm(`${c.title} ${c.pageUrl ?? ""} ${c.url}`);
  if (BLOCKED_DOMAINS.some(d => host.includes(d))) return -1;
  if (BLOCKED_TERMS.some(t => norm(c.title).includes(t))) return -1;

  const nameTokens = tokens(q.name);
  const matched = nameTokens.filter(t => text.includes(t)).length;
  const ratio = nameTokens.length ? matched / nameTokens.length : 0;
  const liquorSite = LIQUOR_DOMAINS.some(d => host.includes(d));
  const alcoholText = ALCOHOL_TERMS.some(t => text.includes(t));

  // Restrict to alcohol: must come from a liquor site or be described as a drink
  if (!liquorSite && !alcoholText) return -1;
  // Must plausibly be this bottle
  if (ratio < 0.5) return -1;

  let score = ratio * 10;
  if (liquorSite) score += 3;
  if (alcoholText) score += 1;
  const producerTokens = tokens(q.producer ?? "").filter(t => !nameTokens.includes(t));
  if (producerTokens.length && producerTokens.some(t => text.includes(t))) score += 2;
  if (q.vintage && text.includes(String(q.vintage))) score += 2;
  if (/\/labels?\//.test(norm(c.url))) score -= 3; // label scans, not the whole bottle
  return score;
}

interface Downloaded { candidate: ImageCandidate; thumb: Buffer }

// Downloads the image and checks it's a real, reasonably sized, bottle-shaped (portrait) photo.
async function fetchUsable(c: ImageCandidate): Promise<Downloaded | null> {
  try {
    const r = await fetch(c.url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const ct = r.headers.get("content-type")?.split(";")[0].trim() ?? "";
    if (!IMAGE_TYPES.includes(ct)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 8000) return null;
    const meta = await sharp(buf).metadata();
    const w = meta.width ?? 0, h = meta.height ?? 0;
    if (h < 250 || w < 80) return null;
    if (h < w * 1.05) return null; // bottles are tall; wide images are usually banners or lineups
    const thumb = await sharp(buf).flatten({ background: "#ffffff" }).resize(256, 256, { fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
    return { candidate: c, thumb };
  } catch {
    return null;
  }
}

let _openai: OpenAI | null = null;
function openai(): OpenAI | null {
  if (!process.env.OPENAI_API_KEY) return null;
  if (!_openai) _openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return _openai;
}

// Asks the vision model which image (if any) is a product photo of this exact bottle.
// Returns the index, null if none match, or undefined if the check couldn't run.
async function visionPick(items: Downloaded[], q: BottleQuery): Promise<number | null | undefined> {
  const client = openai();
  if (!client || items.length === 0) return undefined;
  const desc = [q.name, q.producer && `by ${q.producer}`, q.vintage && `vintage ${q.vintage}`, q.category && `(${q.category})`]
    .filter(Boolean).join(" ");
  try {
    const res = await client.chat.completions.create({
      model: "gpt-4o",
      max_tokens: 50,
      response_format: { type: "json_object" },
      messages: [{
        role: "user",
        content: [
          {
            type: "text",
            text: `You are choosing a product photo for a collection catalogue. Bottle: ${desc}.
Below are ${items.length} numbered images (1-${items.length}). Pick the one that is a clear photo of a single bottle of THIS product: the producer/brand and wine or spirit name on the label must match (vintage may differ slightly). A bottle of the same style from a different producer is NOT a match. Reject images that are not an alcoholic drink bottle, show a different product, show many bottles, glasses, people, gift packs or are illustrations.
Reply with JSON only: {"best": <number or null>}`,
          },
          ...items.map(d => ({
            type: "image_url" as const,
            image_url: { url: `data:image/jpeg;base64,${d.thumb.toString("base64")}`, detail: "low" as const },
          })),
        ],
      }],
    });
    const best = JSON.parse(res.choices[0]?.message?.content ?? "{}").best;
    if (best === null) return null;
    const n = Number(best);
    return Number.isInteger(n) && n >= 1 && n <= items.length ? n - 1 : null;
  } catch {
    return undefined;
  }
}

async function rankedCandidates(q: BottleQuery): Promise<ImageCandidate[]> {
  const query = buildQuery(q);
  let raw = await bingImages(query);
  if (raw.length === 0) raw = await ddgImages(query);
  const seen = new Set<string>();
  return raw
    .filter(c => !seen.has(c.url) && seen.add(c.url))
    .map(c => ({ ...c, score: scoreCandidate(c, q) }))
    .filter(c => c.score >= 0)
    .sort((a, b) => b.score - a.score);
}

async function usableTop(ranked: ImageCandidate[], max: number): Promise<Downloaded[]> {
  const checked = await Promise.all(ranked.slice(0, 10).map(fetchUsable));
  return checked.filter((d): d is Downloaded => d !== null).slice(0, max);
}

// Best single image for automatic use, or null when nothing trustworthy is found.
export async function findBottleImage(q: BottleQuery): Promise<string | null> {
  if (!q.name?.trim()) return null;
  const usable = await usableTop(await rankedCandidates(q), 4);
  if (usable.length === 0) return null;
  const pick = await visionPick(usable, q);
  if (pick === null) return null; // vision says none of them are this bottle
  if (pick === undefined) return usable[0].candidate.score >= 8 ? usable[0].candidate.url : null; // no vision: only confident matches
  return usable[pick].candidate.url;
}

// Several options for the manual picker, best (vision-confirmed) first.
export async function findBottleImageOptions(q: BottleQuery, limit = 6): Promise<ImageCandidate[]> {
  if (!q.name?.trim()) return [];
  const usable = await usableTop(await rankedCandidates(q), limit);
  const pick = await visionPick(usable.slice(0, 4), q);
  const list = usable.map(d => d.candidate);
  if (typeof pick === "number") {
    const [best] = list.splice(pick, 1);
    list.unshift({ ...best, verified: true });
  }
  return list;
}
