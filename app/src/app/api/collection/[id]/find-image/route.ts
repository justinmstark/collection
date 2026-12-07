import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { findBottleImageOptions } from "@/lib/imageSearch";

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

interface ImageResult {
  url: string;
  title: string;
  source: string;
  verified?: boolean;
}

async function trySmwsScrape(smwsCode: string): Promise<ImageResult | null> {
  try {
    const url = `https://www.scotchmalts.com/en-GB/product/${smwsCode}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; CollectionBot/1.0)" },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const html = await res.text();
    const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      ?? html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (ogMatch?.[1]) {
      return { url: ogMatch[1], title: `SMWS ${smwsCode}`, source: "scotchmalts.com" };
    }
    return null;
  } catch {
    return null;
  }
}

export async function GET(_req: NextRequest, { params }: Params) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id } = await params;
  const userId = (session.user as { id: string }).id;

  const item = await db.collectionItem.findFirst({
    where: { id, userId },
    include: { product: true },
  });
  if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const results: ImageResult[] = [];

  const smwsCode = item.product?.smwsCode;
  if (smwsCode) {
    const smwsResult = await trySmwsScrape(smwsCode);
    if (smwsResult) results.push(smwsResult);
  }

  const name = item.product?.name ?? item.customName ?? "";
  const producer = item.product?.producerId
    ? (await db.producer.findUnique({ where: { id: item.product.producerId } }))?.name ?? ""
    : "";
  const options = await findBottleImageOptions({
    name,
    producer,
    category: item.product?.category,
    subcategory: item.product?.subcategory,
    vintage: item.product?.vintage,
  });
  results.push(...options.filter(o => !results.some(r => r.url === o.url)));

  return NextResponse.json(results.slice(0, 6));
}
