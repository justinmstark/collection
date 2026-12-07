import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { valueBottle } from "@/lib/valuation";
import { findBottleImage } from "@/lib/imageSearch";

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { name, producer, category, subcategory, vintage, age } = await req.json();
  if (!name) return NextResponse.json({ error: "name required" }, { status: 400 });

  const [imageUrl, valuation] = await Promise.all([
    findBottleImage({ name, producer, category, subcategory, vintage }),
    valueBottle({ name, producer, category, subcategory, vintage, age: age ? Number(age) : null }),
  ]);

  return NextResponse.json({
    imageUrl,
    price: valuation.price,
    priceSource: valuation.priceSource,
    drinkFrom: valuation.drinkFrom,
    drinkUntil: valuation.drinkUntil,
  });
}
