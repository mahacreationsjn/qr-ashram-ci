"use client";

import { useRouter } from "next/navigation";

export function InstallmentDrilldownRow({
  href,
  children,
}: {
  href: string;
  children: React.ReactNode;
}) {
  const router = useRouter();
  return (
    <tr
      onClick={() => router.push(href)}
      className="cursor-pointer hover:bg-indigo-50 transition-colors"
    >
      {children}
    </tr>
  );
}
