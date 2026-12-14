"use client";

import { QRCodeSVG } from "qrcode.react";

/** On a computer: scan to open the beta page on your phone. */
export function DownloadQr({ url }: { url: string }) {
  return (
    <div className="hidden flex-col items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-5 md:flex">
      <div className="rounded-xl bg-white p-2">
        <QRCodeSVG value={url} size={148} marginSize={1} level="M" bgColor="#ffffff" fgColor="#090a0f" role="img" aria-label="QR code to open this page on your phone" />
      </div>
      <p className="max-w-[11rem] text-center text-xs text-text-secondary">On a computer? Scan with your Android phone to download there.</p>
    </div>
  );
}
