// Saves Google Trends' "Trending now" feed as dist/web/trends.json, for the home screen's list of
// trending searches. The Pages workflow runs it after the build, on every push and every hour.
// Google's own search box offers no trending list in South Korea, and the feed cannot be read from
// a web page (no cross-origin access), so the site carries a copy. A region that fails is left
// empty and the home screen shows no list for it.
// Use: node scripts/trends.ts
import { mkdirSync, writeFileSync } from "node:fs";

// Keyed like the source regions in the app (kr, jp, global).
const REGIONS: Record<string, string> = { kr: "KR", jp: "JP", global: "US" };
const MAX = 10;
const MAX_LENGTH = 24;

function decode(s: string): string {
  return s.replace(/<!\[CDATA\[(.*?)\]\]>/gs, "$1")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").trim();
}

async function trending(geo: string): Promise<string[]> {
  const res = await fetch("https://trends.google.com/trending/rss?geo=" + geo, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error("HTTP " + res.status);
  const xml = await res.text();
  const items = [...xml.matchAll(/<item>(.*?)<\/item>/gs)].map((m, i) => {
    const tag = (name: string) => decode((m[1].match(new RegExp(`<${name}>(.*?)</${name}>`, "s")) || ["", ""])[1]);
    return { text: tag("title"), traffic: parseInt(tag("ht:approx_traffic").replace(/\D/g, ""), 10) || 0, i };
  });
  const seen = new Set<string>();
  return items
    // Long questions and bare numbers read badly as a search to pick.
    .filter((x) => x.text && x.text.length <= MAX_LENGTH && !/^\d+$/.test(x.text))
    .filter((x) => { const k = x.text.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => b.traffic - a.traffic || a.i - b.i)
    .slice(0, MAX)
    .map((x) => x.text);
}

const out: { at: string; regions: Record<string, string[]> } = { at: new Date().toISOString(), regions: {} };
for (const [region, geo] of Object.entries(REGIONS)) {
  try { out.regions[region] = await trending(geo); }
  catch (e) { out.regions[region] = []; console.log(`${geo}: ${(e as Error).message}`); }
  console.log(`${geo}: ${out.regions[region].length}`);
}
mkdirSync("dist/web", { recursive: true });
writeFileSync("dist/web/trends.json", JSON.stringify(out));
