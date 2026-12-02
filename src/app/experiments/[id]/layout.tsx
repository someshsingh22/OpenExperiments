export const runtime = "edge";

import { eq } from "drizzle-orm";
import { getDB } from "@/db";
import { experiments } from "@/db/schema";
import { notFoundUnless } from "@/lib/not-found-unless";

export default async function ExperimentLayout({
  params,
  children,
}: {
  params: Promise<{ id: string }>;
  children: React.ReactNode;
}) {
  const { id } = await params;
  await notFoundUnless(async () => {
    const [row] = await getDB()
      .select({ id: experiments.id })
      .from(experiments)
      .where(eq(experiments.id, id))
      .limit(1);
    return row;
  });
  return children;
}
