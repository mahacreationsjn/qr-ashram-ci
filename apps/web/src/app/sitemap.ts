import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://ashram.quantum-rishi.com";
  const now = new Date();

  const routes = [
    "/",
    "/pricing",
    "/signup",
    "/contact",
    "/company",
    "/terms",
    "/privacy",
    "/refund-policy",
    "/login",
  ];

  return routes.map((route) => ({
    url: `${baseUrl}${route}`,
    lastModified: now,
    changeFrequency: route === "/" ? "weekly" : "monthly",
    priority: route === "/" ? 1 : 0.7,
  }));
}
