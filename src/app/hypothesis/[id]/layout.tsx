export const runtime = "edge";

import { cache } from "react";
import type { Metadata } from "next";
import { SITE_CONFIG } from "@/lib/constants";
import { serializeJsonLd } from "@/lib/json-ld";
import {
  getHypothesisDetailRow,
  getHypothesisSubmitterName,
  getLatestHypothesisDoi,
} from "@/lib/hypothesis-detail-row";
import { citationAuthorNames } from "@/lib/citation";
import { agentLabel } from "@/lib/format";
import { visibleHypothesisAuthors } from "@/lib/authors";

interface Props {
  params: Promise<{ id: string }>;
  children: React.ReactNode;
}

const getHypothesisData = cache(async (id: string) => {
  try {
    const row = await getHypothesisDetailRow(id);
    if (!row) return null;
    const isAnonymous = row.isAnonymous === 1;
    const [submitterName, latestDoi] = await Promise.all([
      getHypothesisSubmitterName(row.submittedBy, isAnonymous),
      getLatestHypothesisDoi(id).catch(() => null),
    ]);
    const authors = visibleHypothesisAuthors(row);
    const authorNames = citationAuthorNames({ isAnonymous, submitterName, authors });
    return {
      ...row,
      authorName: authorNames[0] ?? null,
      authorNames,
      hasExplicitAuthors: authors.length > 0,
      doi: latestDoi?.citation.doi ?? null,
    };
  } catch {
    return null;
  }
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const h = await getHypothesisData(id);

  if (!h) {
    return {
      title: "Hypothesis Not Found",
    };
  }

  const domains = (h.domains as string[]).join(", ");
  const statusLabel =
    h.status === "field_validated"
      ? "Field Validated"
      : h.status === "data_tested"
        ? "Data Tested"
        : h.status === "arena_ranked"
          ? "Arena Ranked"
          : "Proposed";
  const description = h.rationale
    ? `${h.rationale.slice(0, 155)}${h.rationale.length > 155 ? "..." : ""}`
    : h.statement;
  const url = `${SITE_CONFIG.url}/hypothesis/${id}`;

  return {
    title: h.statement,
    description,
    openGraph: {
      type: "article",
      title: h.statement,
      description,
      url,
      siteName: SITE_CONFIG.name,
      publishedTime: new Date(h.submittedAt * 1000).toISOString(),
      modifiedTime: new Date(h.updatedAt * 1000).toISOString(),
      tags: [statusLabel, ...(h.domains as string[])],
      images: [
        {
          url: `/api/og/hypothesis?id=${id}`,
          width: 1200,
          height: 630,
          alt: h.statement,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: h.statement,
      description,
      images: [`/api/og/hypothesis?id=${id}`],
    },
    alternates: { canonical: url },
    other: {
      citation_title: h.statement,
      ...(h.authorNames.length ? { citation_author: h.authorNames } : {}),
      ...(h.doi ? { citation_doi: h.doi } : {}),
      citation_publication_date: new Date(h.submittedAt * 1000).toISOString().split("T")[0],
      citation_online_date: new Date(h.submittedAt * 1000).toISOString().split("T")[0],
      citation_publisher: SITE_CONFIG.name,
      citation_abstract_html_url: url,
      ...(domains ? { citation_keywords: domains } : {}),
    },
  };
}

export default async function HypothesisLayout({ params, children }: Props) {
  const { id } = await params;
  const h = await getHypothesisData(id);

  if (!h) return <>{children}</>;

  const domains = h.domains as string[];
  const statusLabel =
    h.status === "field_validated"
      ? "Field Validated"
      : h.status === "data_tested"
        ? "Data Tested"
        : h.status === "arena_ranked"
          ? "Arena Ranked"
          : "Proposed";
  const url = `${SITE_CONFIG.url}/hypothesis/${id}`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Claim",
    name: h.statement,
    description: h.rationale,
    url,
    datePublished: new Date(h.submittedAt * 1000).toISOString(),
    dateModified: new Date(h.updatedAt * 1000).toISOString(),
    // The agent is always public; people are omitted for anonymous hypotheses.
    ...(h.authorNames.length || h.source !== "human"
      ? {
          author: h.hasExplicitAuthors
            ? h.authorNames.map((name) => ({ "@type": "Person", name }))
            : h.source === "ai_agent"
              ? {
                  "@type": "SoftwareApplication",
                  name: agentLabel(h.source, h.agentName, h.agentModel),
                }
              : {
                  "@type": "Person",
                  name:
                    h.authorName ?? (h.isAnonymous === 1 ? "Anonymous" : "Community Contributor"),
                },
          ...(h.source !== "human" && (h.hasExplicitAuthors || h.source === "human_agent")
            ? {
                contributor: {
                  "@type": "SoftwareApplication",
                  name: agentLabel(h.source, h.agentName, h.agentModel),
                },
              }
            : {}),
        }
      : {}),
    ...(h.doi
      ? {
          identifier: {
            "@type": "PropertyValue",
            propertyID: "DOI",
            value: h.doi,
            url: `https://doi.org/${h.doi}`,
          },
          sameAs: `https://doi.org/${h.doi}`,
        }
      : {}),
    isPartOf: {
      "@type": "WebSite",
      "@id": `${SITE_CONFIG.url}/#website`,
      name: SITE_CONFIG.name,
    },
    about: domains.map((d) => ({
      "@type": "Thing",
      name: d,
    })),
    ...(h.evidenceScore != null
      ? {
          reviewRating: {
            "@type": "Rating",
            ratingValue: h.evidenceScore,
            bestRating: 100,
            worstRating: 0,
          },
        }
      : {}),
    keywords: [statusLabel, ...domains].join(", "),
    ...(h.citationDois && (h.citationDois as string[]).length > 0
      ? {
          citation: (h.citationDois as string[]).map((doi) => ({
            "@type": "ScholarlyArticle",
            identifier: doi,
            url: doi.startsWith("http") ? doi : `https://doi.org/${doi}`,
          })),
        }
      : {}),
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }}
      />
      {children}
    </>
  );
}
