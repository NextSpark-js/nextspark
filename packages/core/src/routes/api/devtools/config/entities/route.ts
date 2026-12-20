import { getAuthorizationSession } from "@nextsparkjs/core/lib/auth/authorization-session";
import { NextResponse } from "next/server";
import { createApiError } from '@nextsparkjs/core/lib/api/error-response';
import { getEntityRegistry, setEntityRegistry } from "@nextsparkjs/core/lib/entities/queries";
import type { EntityConfig, ChildEntityDefinition } from "@nextsparkjs/core/lib/entities/types";
import { withRateLimitTier } from '@nextsparkjs/core/lib/api/rate-limit';
import { corsPreflight } from '@nextsparkjs/core/lib/api/cors-response';
// Import registry directly - webpack resolves @nextsparkjs/registries alias at compile time
import { ENTITY_REGISTRY, ENTITY_METADATA } from '@nextsparkjs/registries/entity-registry';

// Initialize registry at module load time, as the entity routes do: without it this route reads an empty registry
// until a request reaches one of them (#665)
setEntityRegistry(ENTITY_REGISTRY, ENTITY_METADATA);

// Type guard to check if entity is a full EntityConfig
function isEntityConfig(entity: EntityConfig | ChildEntityDefinition): entity is EntityConfig {
  return 'slug' in entity
}

/**
 * Entity information structure
 */
interface EntityInfo {
  slug: string;
  name: string;
  pluralName: string;
  icon: string;
  enabled: boolean;
  access: {
    public: boolean;
    api: boolean | Partial<Record<"read" | "create" | "update" | "delete", boolean>>;
    metadata: boolean;
    shared: boolean;
  };
  fields: {
    name: string;
    type: string;
    label?: string;
    required?: boolean;
  }[];
  // Note: Permissions are now defined centrally in permissions.config.ts
  // Use PermissionService to query entity permissions
}

/**
 * GET /api/devtools/config/entities
 *
 * Returns entity registry information
 * Only accessible to developer role
 */
export const GET = withRateLimitTier(async (request: Request) => {
  try {
    // Verify developer role
    const session = await getAuthorizationSession(request.headers);

    if (!session?.user || session.user.role !== "developer") {
      return createApiError("Developer access required", 403, undefined, 'FORBIDDEN');
    }

    // Build entity info array
    const entities: EntityInfo[] = [];
    const registry = getEntityRegistry();

    for (const [, entry] of Object.entries(registry)) {
      const config = entry.config;
      if (!isEntityConfig(config)) continue;

      entities.push({
        slug: config.slug,
        name: config.names.singular,
        pluralName: config.names.plural,
        icon: config.icon?.name || 'Circle',
        enabled: config.enabled,
        access: config.access,
        fields: config.fields?.map((field: {
          name: string;
          type: string;
          label?: string;
          required?: boolean;
        }) => ({
          name: field.name,
          type: field.type,
          label: field.label,
          required: field.required,
        })) || [],
        // Note: Permissions are now centralized in permissions.config.ts
      });
    }

    // Sort entities alphabetically
    entities.sort((a, b) => a.slug.localeCompare(b.slug));

    return NextResponse.json(
      {
        success: true,
        data: {
          entities,
          count: entities.length,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("[API] /api/devtools/config/entities error:", error);
    return createApiError("Failed to load entity configuration", 500, undefined, 'INTERNAL_ERROR');
  }
}, 'read');

export const OPTIONS = corsPreflight;
