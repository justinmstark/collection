import OpenAI from "openai";

// Looks up a bottle's current Australian retail price (and, for wine, its drinking
// window) using OpenAI's web search, so figures come from real retailer/critic pages.

export interface ValuationQuery {
  name: string;
  producer?: string | null;
  category?: string | null;
  subcategory?: string | null;
  vintage?: number | string | null;
  age?: number | null;
}

export interface ValuationResult {
  price: number | null;      // AUD per bottle
  priceSource: string | null; // retailer or site the price came from
  drinkFrom: number | null;   // wine only
  drinkUntil: number | null;  // wine only
  vintage: number | null;     // vintage the figures refer to, if known
}

let _client: OpenAI | null = null;
function client(): OpenAI | null {
  if (!process.env.OPENAI_API_KEY) return null;
  if (!_client) _client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  return _client;
}

const EMPTY: ValuationResult = { price: null, priceSource: null, drinkFrom: null, drinkUntil: null, vintage: null };

function toYear(v: unknown): number | null {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  return Number.isInteger(n) && n >= 1900 && n <= 2100 ? n : null;
}

export async function valueBottle(q: ValuationQuery): Promise<ValuationResult> {
  const c = client();
  if (!c || !q.name?.trim()) return EMPTY;
  const isWine = (q.category ?? "").toLowerCase() === "wine";
  const year = new Date().getFullYear();
  const desc = [
    q.producer && !q.name.toLowerCase().includes(q.producer.toLowerCase()) ? q.producer : "",
    q.name,
    q.vintage ? `vintage ${q.vintage}` : "",
    q.age ? `${q.age} year old` : "",
    q.subcategory ? `(${q.subcategory})` : q.category ? `(${q.category})` : "",
  ].filter(Boolean).join(" ");

  const prompt = `Find the current Australian retail price in AUD for one standard bottle of: ${desc}.
Search Australian retailers (e.g. Dan Murphy's, BWS, Liquorland, Vintage Cellars, the winery/distillery's own site, Wine-Searcher AU). Use the typical current shelf price for a single bottle, not a case, auction lot or sale price. If this exact vintage isn't listed, use the nearest vintage of the same wine.${isWine ? `
Also give the recommended drinking window (calendar years) for this wine and vintage, from critic or winery guidance where available; otherwise estimate from the style, region and vintage. The current year is ${year}.` : ""}
Reply with JSON only, no markdown:
{"price": number or null, "priceSource": "site name" or null, "vintage": number or null${isWine ? `, "drinkFrom": year or null, "drinkUntil": year or null` : ""}}`;

  try {
    const res = await c.responses.create({
      model: "gpt-4.1",
      tools: [{ type: "web_search_preview", search_context_size: "medium", user_location: { type: "approximate", country: "AU" } }],
      input: prompt,
    });
    const text = res.output_text ?? "";
    const json = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
    const price = typeof json.price === "number" && json.price > 3 && json.price < 100000 ? Math.round(json.price * 100) / 100 : null;
    let drinkFrom = isWine ? toYear(json.drinkFrom) : null;
    let drinkUntil = isWine ? toYear(json.drinkUntil) : null;
    if (drinkFrom && drinkUntil && drinkUntil < drinkFrom) [drinkFrom, drinkUntil] = [drinkUntil, drinkFrom];
    return {
      price,
      priceSource: price && typeof json.priceSource === "string" ? json.priceSource.slice(0, 120) : null,
      drinkFrom,
      drinkUntil,
      vintage: toYear(json.vintage),
    };
  } catch {
    return EMPTY;
  }
}
