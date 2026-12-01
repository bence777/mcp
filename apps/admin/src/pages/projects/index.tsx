import { useState } from "react";
import Link from "next/link";
import { Button, Flex, Heading, Table, Text } from "@chakra-ui/react";
import { ProjectInputSchema, type JsonObject } from "@evolving/sdk";
import { api } from "../../lib/api";
import { useWorkspace } from "../../components/workspace";
import {
  date,
  Empty,
  ErrorNotice,
  PageTitle,
  Panel,
  SchemaForm,
  notify,
} from "../../components/ui";
export default function Projects() {
  const { projects, refresh, selectProject, error } = useWorkspace(),
    [show, setShow] = useState(false);
  async function create(data: JsonObject) {
    const project = await api<{ id: string }>(
      "/projects",
      "POST",
      ProjectInputSchema.parse(data),
    );
    selectProject(project.id);
    refresh();
    setShow(false);
    notify("Project created");
  }
  return (
    <>
      <PageTitle
        eyebrow="Independent by default"
        title="Projects"
        description="Each project has its own modules, configuration, pages and data."
        actions={
          <Button onClick={() => setShow(!show)}>
            {show ? "Close form" : "New project"}
          </Button>
        }
      />
      <ErrorNotice message={error} retry={refresh} />
      {show && (
        <Panel mb="6">
          <Heading size="lg" mb="6">
            Create a project
          </Heading>
          <SchemaForm
            key="new"
            schema={{
              type: "object",
              properties: {
                name: { type: "string", title: "Project name", minLength: 1 },
                slug: { type: "string", title: "URL slug", minLength: 1 },
                description: { type: "string", title: "Description" },
              },
              required: ["name", "slug"],
            }}
            initial={{ name: "", slug: "", description: "" }}
            onSave={create}
            label="Create project"
          />
        </Panel>
      )}
      <Panel p="0">
        {projects.length ? (
          <Table.ScrollArea>
            <Table.Root>
              <Table.Header>
                <Table.Row bg="transparent">
                  <Table.ColumnHeader p="5">Project</Table.ColumnHeader>
                  <Table.ColumnHeader>Modules</Table.ColumnHeader>
                  <Table.ColumnHeader>Pages</Table.ColumnHeader>
                  <Table.ColumnHeader>Created</Table.ColumnHeader>
                  <Table.ColumnHeader />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {projects.map((project) => (
                  <Table.Row key={project.id} bg="transparent">
                    <Table.Cell p="5">
                      <Link href={`/projects/${project.id}`}>
                        <Text fontWeight="500">{project.name}</Text>
                        <Text color="var(--muted)" fontSize="13px" mt="1">
                          /{project.slug}
                        </Text>
                      </Link>
                    </Table.Cell>
                    <Table.Cell>
                      {project._count?.installations ?? 0}
                    </Table.Cell>
                    <Table.Cell>{project._count?.pages ?? 0}</Table.Cell>
                    <Table.Cell color="var(--muted)">
                      {date(project.createdAt)}
                    </Table.Cell>
                    <Table.Cell>
                      <Flex gap="2">
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`/projects/${project.id}`}>Details</Link>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            selectProject(project.id);
                            notify(`Switched to ${project.name}`);
                          }}
                        >
                          Select
                        </Button>
                      </Flex>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Table.ScrollArea>
        ) : (
          <Empty
            title="Create your first project"
            description="Give your application a name and a unique URL slug."
          />
        )}
      </Panel>
    </>
  );
}
