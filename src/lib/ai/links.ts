import type { AppRole } from "@/types/database";
import { manualGuides } from "@/lib/help/manual";
import { trainingRoles } from "@/lib/training/courses";
import { canUserAccessRoles, ERP_ROUTE_CATALOG, type GuideLink } from "./knowledge";

const STATIC_MANUAL_PATHS = new Set(manualGuides.map((g) => `/manual/${g.id}`));
const STATIC_TRAINING_PATHS = new Set([
  "/training",
  ...trainingRoles.flatMap((r) => [`/training/${r.id}`, ...r.lessons.map((l) => `/training/${r.id}/${l}`)]),
]);

/**
 * Verifies that an internal app link is a real Nognog ERP route and allowed for the user's roles.
 * Rejects external URLs, protocol tricks, and hallucinated routes.
 */
export function isAllowedGuideHref(href: string, userRoles: readonly AppRole[]): boolean {
  const trimmed = href.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\") || /\s/.test(trimmed)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed, "https://nognog.invalid");
  } catch {
    return false;
  }
  if (parsed.origin !== "https://nognog.invalid") return false;

  const normalized = parsed.pathname.replace(/\/+$/, "") || "/";
  const fullNormalized = `${normalized}${parsed.search}`;

  if (STATIC_TRAINING_PATHS.has(normalized)) return true;

  if (STATIC_MANUAL_PATHS.has(normalized)) {
    const id = normalized.slice("/manual/".length);
    const guide = manualGuides.find((g) => g.id === id);
    return Boolean(guide && canUserAccessRoles(userRoles, guide.roles));
  }

  const exactRoute = ERP_ROUTE_CATALOG.find((r) => r.href === fullNormalized || r.href === normalized);
  if (exactRoute) {
    return canUserAccessRoles(userRoles, exactRoute.roles);
  }

  return false;
}

/**
 * Extracts verified clickable links from Markdown `[Label](/path)` tokens inside an assistant message,
 * falling back to top relevant candidate links when the model wrote plain text without links.
 */
export function extractVerifiedGuideLinks(
  markdown: string,
  userRoles: readonly AppRole[],
  fallbackCandidates: readonly GuideLink[] = [],
  maxLinks = 4
): GuideLink[] {
  const links: GuideLink[] = [];
  const seen = new Set<string>();
  const regex = /\[([^\]]{1,80})\]\((\/[^)\s]{1,200})\)/g;

  for (const match of markdown.matchAll(regex)) {
    const label = match[1].trim();
    const href = match[2].trim();
    if (!label || !isAllowedGuideHref(href, userRoles) || seen.has(href)) continue;
    seen.add(href);
    const catalogMatch = ERP_ROUTE_CATALOG.find((r) => r.href === href);
    links.push({
      href,
      label,
      description: catalogMatch?.whereToFind ?? (href.startsWith("/manual") ? "User manual" : href.startsWith("/training") ? "Training videos" : undefined),
    });
    if (links.length >= maxLinks) return links;
  }

  for (const candidate of fallbackCandidates) {
    if (links.length >= maxLinks) break;
    if (!isAllowedGuideHref(candidate.href, userRoles) || seen.has(candidate.href)) continue;
    seen.add(candidate.href);
    links.push(candidate);
  }

  return links;
}

export function sanitizeSessionTitle(question: string): string {
  const cleaned = question.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New guide chat";
  if (cleaned.length <= 72) return cleaned;
  return `${cleaned.slice(0, 69).trimEnd()}...`;
}
