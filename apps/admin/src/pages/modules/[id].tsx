import { useRouter } from "next/router";
import type { JsonObject, ViewNode } from "@evolving/sdk";
import { useResource } from "../../lib/api";
import { useWorkspace } from "../../components/workspace";
import { CodeView, ModuleView } from "../../components/module-view";
import {
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
} from "../../components/ui";
import type { Installation } from "../../lib/types";
export default function ModulePage() {
  const router = useRouter(),
    id = typeof router.query.id === "string" ? router.query.id : "",
    path = typeof router.query.path === "string" ? router.query.path : "",
    { project } = useWorkspace();
  const base =
    project && id ? `/projects/${project.id}/installations/${id}` : null;
  const installation = useResource<Installation>(base),
    view = useResource<{
      kind: string;
      view?: ViewNode;
      checksum?: string;
      entrypoint?: string;
      configuration: JsonObject;
    }>(
      base
        ? `${base}/view${path ? `?path=${encodeURIComponent(path)}` : ""}`
        : null,
    );
  const context = {
    projectId: project?.id ?? "",
    moduleSlug: installation.data?.moduleVersion.module.slug ?? "",
    configuration: view.data?.configuration ?? {},
    admin: true,
  };
  return (
    <>
      <PageTitle
        eyebrow={project?.name}
        title={
          installation.data?.moduleVersion.module.name ?? "Module workspace"
        }
        description="Provided by an installed module. This page is registered from its manifest."
      />
      <ErrorNotice
        message={installation.error ?? view.error}
        retry={view.refresh}
      />
      {view.loading ? (
        <Loading />
      ) : view.data?.kind === "declarative" && view.data.view ? (
        <ModuleView node={view.data.view} context={context} />
      ) : view.data?.kind === "code" ? (
        <CodeView
          checksum={view.data.checksum ?? ""}
          entrypoint={view.data.entrypoint ?? ""}
          context={context}
        />
      ) : !project ? (
        <Panel>
          <Empty
            title="Select a project"
            description="Module pages belong to a project installation."
          />
        </Panel>
      ) : null}
    </>
  );
}
