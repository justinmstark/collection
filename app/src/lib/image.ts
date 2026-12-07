import convert from "heic-convert";

export interface NormalizedImage {
  buffer: Buffer;
  contentType: string;
  ext: string;
}

const HEIC_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"]);

// iPhone photos are HEIC/HEIF. Browsers (except Safari), sharp's prebuilt binaries and the
// vision API can't read them, so detect by MIME type, extension or file signature.
export function isHeic(buffer: Buffer, type?: string, name?: string): boolean {
  if (type && /^image\/hei[cf](-sequence)?$/i.test(type)) return true;
  if (name && /\.hei[cf]$/i.test(name)) return true;
  if (buffer.length >= 12 && buffer.toString("ascii", 4, 8) === "ftyp") {
    return HEIC_BRANDS.has(buffer.toString("ascii", 8, 12).toLowerCase());
  }
  return false;
}

// Returns the upload as-is, or converted to JPEG if it is HEIC/HEIF.
export async function normalizeImage(file: File): Promise<NormalizedImage> {
  const buffer = Buffer.from(await file.arrayBuffer());
  if (isHeic(buffer, file.type, file.name)) {
    const jpeg = await convert({ buffer, format: "JPEG", quality: 0.9 });
    return { buffer: Buffer.from(jpeg), contentType: "image/jpeg", ext: "jpg" };
  }
  const ext = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase() : "jpg";
  return { buffer, contentType: file.type || "image/jpeg", ext };
}
