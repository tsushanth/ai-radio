import type { MetadataRoute } from 'next';
import { sitemapEntries } from '@/lib/lang-pages';

export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapEntries();
}
