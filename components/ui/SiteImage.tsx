"use client";

import Image, { type ImageLoaderProps, type ImageProps } from "next/image";
import { isMediaPath, optimizedMediaUrl } from "@/lib/media";

/** Uploads are resized from their public URL (lib/media.ts optimizedMediaUrl), as the .fit app does. */
const mediaLoader = ({ src, width }: ImageLoaderProps) => optimizedMediaUrl(src, width);

/**
 * next/image for listing pictures. An upload (/media/<id>) used to be sent as stored, often a multi-megabyte
 * PNG; here it goes through the image optimizer at the width the layout needs, as WebP. Every other source
 * keeps Next's default loader. A client component, because a loader is a function.
 */
export function SiteImage({ alt, ...props }: ImageProps) {
  const media = typeof props.src === "string" && isMediaPath(props.src);
  return <Image alt={alt} {...props} {...(media ? { loader: mediaLoader } : {})} />;
}
