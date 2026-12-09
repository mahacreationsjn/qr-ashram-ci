"use client";

import { QRCodeSVG } from "qrcode.react";

interface QRCodeCardProps {
  value: string;
  label: string;
  sublabel?: string;
  size?: number;
}

export function QRCodeCard({ value, label, sublabel, size = 120 }: QRCodeCardProps) {
  return (
    <div className="inline-flex flex-col items-center gap-2 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <QRCodeSVG
        value={value}
        size={size}
        bgColor="#ffffff"
        fgColor="#1a1a2e"
        level="M"
      />
      <div className="text-center">
        <p className="text-sm font-medium text-charcoal">{label}</p>
        {sublabel && (
          <p className="text-xs text-gray-inst">{sublabel}</p>
        )}
        <p className="mt-1 font-mono text-xs text-gray-inst">{value}</p>
      </div>
    </div>
  );
}
