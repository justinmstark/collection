import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { searchPrice } from "@/lib/enrich";
import { findBottleImage } from "@/lib/imageSearch";

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { name, producer, category, subcategory, vintage } = await req.json();
  if (!name) return NextResponse.json({ error: "name required" }, { status: 400 });

  const [imageUrl, price] = await Promise.all([
    findBottleImage({ name, producer, category, subcategory, vintage }),
    searchPrice(name, producer ?? ""),
  ]);

  return NextResponse.json({ imageUrl, price });
}
