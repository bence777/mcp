import type { ComponentType } from "react";
import type { JsonObject } from "@evolving/sdk";
export interface ReviewedModuleProps {
  projectId: string;
  moduleSlug: string;
  configuration: JsonObject;
}
// Generated only by pnpm module:build after explicit approval of an exact source checksum.
export const reviewedModules: Record<
  string,
  ComponentType<ReviewedModuleProps>
> = {};
