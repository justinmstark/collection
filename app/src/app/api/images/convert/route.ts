import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { normalizeImage } from "@/lib/image";

export const dynamic = 'force-dynamic';

// Converts an uploaded HEIC/HEIF photo to JPEG so the browser can preview it.
// Other formats are returned unchanged.
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const formData = await req.formData();
  const file = formData.get("image") as File | null;
  if (!file) return NextResponse.json({ error: "No image provided" }, { status: 400 });

  try {
    const { buffer, contentType } = await normalizeImage(file);
    return new NextResponse(new Uint8Array(buffer), { headers: { "Content-Type": contentType } });
  } catch {
    return NextResponse.json({ error: "Could not read image" }, { status: 422 });
  }
}
