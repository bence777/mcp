import type {
  ConfigurationSchema,
  JsonObject,
  ModuleManifest,
} from "@evolving/sdk";
export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: string;
  _count?: { installations: number; pages: number };
}
export interface Version {
  id: string;
  version: string;
  status: string;
  checksum: string;
  validationStatus: string;
  manifest: ModuleManifest;
  createdAt: string;
  module?: RegistryModule;
  _count?: { installations: number };
}
export interface RegistryModule {
  id: string;
  slug: string;
  name: string;
  description: string;
  type: string;
  status: string;
  tags: string[];
  capabilities: string[];
  documentation?: string;
  versions?: Version[];
  score?: number;
  installationCount?: number;
}
export interface Installation {
  id: string;
  projectId: string;
  enabled: boolean;
  configuration: JsonObject;
  moduleVersion: Version & { module: RegistryModule };
  overrides: { filePath: string; content: string }[];
  revisions: { id: string; moduleVersionId: string }[];
}
export interface Audit {
  id: string;
  action: string;
  entityId: string;
  projectId: string | null;
  createdAt: string;
}
export interface Navigation {
  title: string;
  path: string;
  component: string;
  installationId: string;
  moduleSlug: string;
  checksum: string;
}
export interface RecordsResult {
  items: { id: string; data: JsonObject; createdAt: string }[];
  total: number;
  page: number;
  limit: number;
  schema: ConfigurationSchema;
}
