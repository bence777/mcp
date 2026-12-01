import { ProjectMembers } from "../../components/project-members";
import { useRouter } from "next/router";
import Link from "next/link";
import { Button, Grid, Heading, Text } from "@chakra-ui/react";
import { ProjectInputSchema } from "@evolving/sdk";
import { api, useResource } from "../../lib/api";
import type { Project } from "../../lib/types";
import { useWorkspace } from "../../components/workspace";
import {
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  SchemaForm,
  notify,
} from "../../components/ui";
export default function ProjectDetails() {
  const router = useRouter(),
    id = typeof router.query.id === "string" ? router.query.id : "";
  const { data, error, loading, refresh } = useResource<Project>(
      id ? `/projects/${id}` : null,
    ),
    workspace = useWorkspace();
  return (
    <>
      <PageTitle
        eyebrow="Project settings"
        title={data?.name ?? "Project"}
        description={data?.description ?? "Manage your project workspace."}
        actions={
          <Button
            onClick={() => {
              workspace.selectProject(id);
              notify("Project selected");
            }}
          >
            Select project
          </Button>
        }
      />
      <ErrorNotice message={error} retry={refresh} />
      {id && <ProjectMembers projectId={id} />}
      {loading ? (
        <Loading />
      ) : (
        data && (
          <Grid templateColumns={{ base: "1fr", xl: "1.5fr 1fr" }} gap="6">
            <Panel>
              <Heading size="lg" mb="6">
                Project details
              </Heading>
              <SchemaForm
                key={data.id}
                schema={{
                  type: "object",
                  properties: {
                    name: { type: "string", title: "Name" },
                    slug: { type: "string", title: "Slug" },
                    description: { type: "string", title: "Description" },
                  },
                  required: ["name", "slug"],
                }}
                initial={{
                  name: data.name,
                  slug: data.slug,
                  description: data.description ?? "",
                }}
                onSave={async (values) => {
                  await api(
                    `/projects/${id}`,
                    "PATCH",
                    ProjectInputSchema.parse(values),
                  );
                  refresh();
                  workspace.refresh();
                  notify("Project updated");
                }}
              />
            </Panel>
            <Panel>
              <Heading size="lg" mb="4">
                Open the workspace
              </Heading>
              <Text color="var(--muted)" mb="6">
                Select this project, then manage its installed modules or
                connect an external AI client.
              </Text>
              <Button
                asChild
                variant="outline"
                mr="3"
                onClick={() => workspace.selectProject(id)}
              >
                <Link href="/installed">Installed modules</Link>
              </Button>
              <Button
                asChild
                variant="outline"
                onClick={() => workspace.selectProject(id)}
              >
                <Link href="/ai-integration">AI integrations</Link>
              </Button>
            </Panel>
          </Grid>
        )
      )}
    </>
  );
}
