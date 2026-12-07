import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { normalizeImage } from "@/lib/image";
import { identifyBottles } from "@/lib/claude";

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const formData = await req.formData();
  const file = formData.get("image") as File | null;
  if (!file) return NextResponse.json({ error: "No image provided" }, { status: 400 });

  const { buffer, contentType: mediaType } = await normalizeImage(file);
  const base64 = buffer.toString("base64");

  const bottles = await identifyBottles(base64, mediaType);
  return NextResponse.json(bottles);
}
