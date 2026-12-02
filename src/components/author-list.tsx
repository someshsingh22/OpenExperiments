import Link from "next/link";
import { Fragment } from "react";
import { Users } from "lucide-react";
import type { CitationAuthor } from "@/lib/types";

const LINK_CLS =
  "underline decoration-stone-300 underline-offset-2 hover:text-stone-900 hover:decoration-stone-500";

// Authors with an account link to their profile; others get a mailto: link.
export function AuthorList({
  authors,
  className = "flex items-center gap-1",
  iconClassName = "h-4 w-4",
}: {
  authors?: CitationAuthor[];
  className?: string;
  iconClassName?: string;
}) {
  if (!authors?.length) return null;
  return (
    <span className={className}>
      <Users className={`${iconClassName} shrink-0`} aria-hidden="true" />
      <span className="sr-only">Authors: </span>
      <span>
        {authors.map((a, i) => (
          <Fragment key={`${a.name}-${i}`}>
            {i > 0 && ", "}
            {a.userId ? (
              <Link href={`/profile/${a.userId}`} className={LINK_CLS}>
                {a.name}
              </Link>
            ) : a.email ? (
              <a href={`mailto:${a.email}`} className={LINK_CLS}>
                {a.name}
              </a>
            ) : (
              a.name
            )}
          </Fragment>
        ))}
      </span>
    </span>
  );
}
