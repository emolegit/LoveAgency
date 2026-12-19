import sharp from "sharp";

export const photoLimit = 8 * 1024 * 1024;
const formats = {
  "image/jpeg": "jpeg",
  "image/png": "png",
  "image/webp": "webp",
} as const;
export const photoTypes = Object.keys(formats);

export async function encodePhoto(input: Buffer, contentType: string) {
  const mime = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    !Object.hasOwn(formats, mime) ||
    !input.length ||
    input.length > photoLimit
  )
    return null;
  try {
    const source = sharp(input, {
      limitInputPixels: 24_000_000,
      failOn: "warning",
    });
    const metadata = await source.metadata();
    if (
      metadata.format !== formats[mime as keyof typeof formats] ||
      (metadata.pages ?? 1) !== 1
    ) {
      return null;
    }
    // Apply orientation before the default metadata removal during transcoding.
    return await source
      .rotate()
      .resize(1600, 1600, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 84 })
      .toBuffer();
  } catch {
    return null;
  }
}
