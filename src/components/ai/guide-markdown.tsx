"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { AppRole } from "@/types/database";
import { isAllowedGuideHref } from "@/lib/ai/links";

function renderInline(text: string, roles: readonly AppRole[], onNavigate?: () => void): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRegex = /(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let key = 0;

  for (const match of text.matchAll(tokenRegex)) {
    const start = match.index ?? 0;
    if (start > lastIndex) {
      nodes.push(text.slice(lastIndex, start));
    }
    const token = match[0];

    if (token.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        if (isAllowedGuideHref(href, roles)) {
          const isExternalNewTab = href.startsWith("/training") || href.startsWith("/manual");
          nodes.push(
            isExternalNewTab ? (
              <a
                key={`lnk-${key++}`}
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-0.5 font-semibold text-cyan-700 underline decoration-cyan-600/40 underline-offset-2 hover:text-cyan-800"
              >
                <span>{label}</span>
                <HugeiconsIcon icon={ArrowUpRight01Icon} size={13} className="shrink-0" />
              </a>
            ) : (
              <Link
                key={`lnk-${key++}`}
                href={href}
                onClick={onNavigate}
                className="inline-flex items-center gap-0.5 font-semibold text-cyan-700 underline decoration-cyan-600/40 underline-offset-2 hover:text-cyan-800"
              >
                <span>{label}</span>
                <HugeiconsIcon icon={ArrowUpRight01Icon} size={13} className="shrink-0" />
              </Link>
            )
          );
        } else {
          nodes.push(<span key={`txt-${key++}`} className="font-medium">{label}</span>);
        }
      }
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`b-${key++}`} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code key={`c-${key++}`} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[12px] text-slate-800">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`i-${key++}`} className="italic text-slate-600">
          {token.slice(1, -1)}
        </em>
      );
    }

    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

type Block =
  | { type: "heading"; text: string }
  | { type: "ol"; items: string[] }
  | { type: "ul"; items: string[] }
  | { type: "p"; text: string };

function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    if (/^#{1,3}\s+/.test(trimmed)) {
      blocks.push({ type: "heading", text: trimmed.replace(/^#{1,3}\s+/, "") });
      i++;
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+[.)]\s+/, ""));
        i++;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ""));
        i++;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    const paragraphLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^(#{1,3}\s+|\d+[.)]\s+|[-*•]\s+)/.test(lines[i].trim())
    ) {
      paragraphLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ type: "p", text: paragraphLines.join(" ") });
  }

  return blocks;
}

export function GuideMarkdown({
  content,
  roles,
  streaming = false,
  onNavigate,
}: {
  content: string;
  roles: readonly AppRole[];
  streaming?: boolean;
  onNavigate?: () => void;
}) {
  const blocks = parseBlocks(content);

  return (
    <div className="space-y-2.5 text-[13.5px] leading-6 text-slate-700">
      {blocks.map((block, index) => {
        const isLast = index === blocks.length - 1;
        const cursor = streaming && isLast ? (
          <span
            aria-hidden
            className="ml-1 inline-block h-4 w-1.5 translate-y-0.5 rounded-full bg-cyan-600 animate-pulse"
          />
        ) : null;

        if (block.type === "heading") {
          return (
            <p key={index} className="pt-1 text-sm font-semibold text-slate-900">
              {renderInline(block.text, roles, onNavigate)}
              {cursor}
            </p>
          );
        }

        if (block.type === "ol") {
          return (
            <ol key={index} className="space-y-2">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-cyan-50 text-[11px] font-semibold text-cyan-800">
                    {itemIdx + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    {renderInline(item, roles, onNavigate)}
                    {itemIdx === block.items.length - 1 ? cursor : null}
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        if (block.type === "ul") {
          return (
            <ul key={index} className="space-y-1.5 pl-1">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="flex items-start gap-2">
                  <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-cyan-600/70" />
                  <span className="min-w-0 flex-1">
                    {renderInline(item, roles, onNavigate)}
                    {itemIdx === block.items.length - 1 ? cursor : null}
                  </span>
                </li>
              ))}
            </ul>
          );
        }

        return (
          <p key={index}>
            {renderInline(block.text, roles, onNavigate)}
            {cursor}
          </p>
        );
      })}
    </div>
  );
}
