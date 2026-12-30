import { MetadataRoute } from "next";
import { getAllPosts } from "@/lib/posts";
import { readPhotoManifest, getAvailablePrints } from "@/lib/photos";

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";
  const now = new Date();
  const routes: MetadataRoute.Sitemap = [
    { url: `${baseUrl}/`, lastModified: now },
    { url: `${baseUrl}/photos`, lastModified: now },
    { url: `${baseUrl}/photos/prints`, lastModified: now },
    { url: `${baseUrl}/blog`, lastModified: now },
    { url: `${baseUrl}/labs`, lastModified: now },
    { url: `${baseUrl}/greek-theogeny`, lastModified: now },
    { url: `${baseUrl}/transit-theogony`, lastModified: now },
    { url: `${baseUrl}/labs/samd-fda-pre-sub-quiz`, lastModified: now },
    { url: `${baseUrl}/labs/samd-startup-quiz`, lastModified: now },
    { url: `${baseUrl}/labs/samd-qms-stages`, lastModified: now },
    { url: `${baseUrl}/labs/samd-iso-standard-quiz`, lastModified: now },
    { url: `${baseUrl}/labs/tax-schedule-comparison`, lastModified: now },
    { url: `${baseUrl}/labs/hlth-2026-field-notes`, lastModified: now },
    { url: `${baseUrl}/labs/what-would-it-buy`, lastModified: now },
  ];
  const posts = getAllPosts();
  for (const p of posts) {
    routes.push({
      url: `${baseUrl}/blog/${p.slug}`,
      lastModified: new Date(p.date),
    });
  }
  const manifest = readPhotoManifest();
  for (const a of manifest.albums) {
    routes.push({
      url: `${baseUrl}/photos/${a.id}`,
      lastModified: now,
    });
  }
  for (const p of getAvailablePrints()) {
    routes.push({
      url: `${baseUrl}/photos/prints/${p.id}`,
      lastModified: now,
    });
  }
  return routes;
}


