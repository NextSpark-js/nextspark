import { BlockDetailViewer } from "@nextsparkjs/core/components/devtools/BlockDetailViewer";
import { BLOCK_REGISTRY } from "@nextsparkjs/registries/block-registry";
import { notFound } from "next/navigation";
import { BlockTextsScope } from "@nextsparkjs/core/routes/_internal/block-texts-scope";

interface BlockDetailPageProps {
  params: Promise<{
    slug: string;
  }>;
}

/**
 * Block Detail Page
 *
 * Displays detailed information about a specific page builder block.
 * Shows fields, configuration, and test coverage.
 */
export default async function BlockDetailPage({ params }: BlockDetailPageProps) {
  const { slug } = await params;

  // Verify block exists
  if (!BLOCK_REGISTRY[slug]) {
    notFound();
  }

  return (
    <div className="space-y-6" data-cy={`devtools-block-detail-${slug}`}>
      <BlockTextsScope>
        <BlockDetailViewer slug={slug} />
      </BlockTextsScope>
    </div>
  );
}

/**
 * Generate static params for all blocks.
 *
 * Cache Components needs at least one result. A project with no blocks (the productivity template) returns a
 * placeholder no block matches, so the page answers notFound() instead of failing the build.
 */
export async function generateStaticParams() {
  const slugs = Object.keys(BLOCK_REGISTRY);
  return (slugs.length > 0 ? slugs : ["_none"]).map((slug) => ({
    slug,
  }));
}
