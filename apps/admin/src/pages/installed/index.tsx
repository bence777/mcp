import Link from "next/link";
import { Button, Flex, Table, Text } from "@chakra-ui/react";
import { api, useResource } from "../../lib/api";
import type { Installation } from "../../lib/types";
import { useWorkspace } from "../../components/workspace";
import {
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  Status,
  notify,
  report,
} from "../../components/ui";
export default function Installed() {
  const { project } = useWorkspace(),
    { data, error, loading, refresh } = useResource<Installation[]>(
      project ? `/projects/${project.id}/installations` : null,
    );
  return (
    <>
      <PageTitle
        eyebrow={project?.name ?? "Project workspace"}
        title="Installed modules"
        description="Manage versions and configuration. Local changes stay with this project."
        actions={
          <Button asChild variant="outline">
            <Link href="/registry">Browse registry</Link>
          </Button>
        }
      />
      <ErrorNotice message={error} retry={refresh} />
      {loading ? (
        <Loading />
      ) : (
        <Panel p="0">
          {data?.length ? (
            <Table.ScrollArea>
              <Table.Root>
                <Table.Header>
                  <Table.Row bg="transparent">
                    <Table.ColumnHeader p="5">Module</Table.ColumnHeader>
                    <Table.ColumnHeader>Version</Table.ColumnHeader>
                    <Table.ColumnHeader>Status</Table.ColumnHeader>
                    <Table.ColumnHeader>Local changes</Table.ColumnHeader>
                    <Table.ColumnHeader />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {data.map((installation) => (
                    <Table.Row key={installation.id} bg="transparent">
                      <Table.Cell p="5">
                        <Link href={`/installed/${installation.id}`}>
                          <Text fontWeight="500">
                            {installation.moduleVersion.module.name}
                          </Text>
                          <Text fontSize="13px" color="var(--muted)" mt="1">
                            {installation.moduleVersion.module.type.toLowerCase()}
                          </Text>
                        </Link>
                      </Table.Cell>
                      <Table.Cell>
                        v{installation.moduleVersion.version}
                      </Table.Cell>
                      <Table.Cell>
                        <Status
                          value={installation.enabled ? "enabled" : "disabled"}
                        />
                      </Table.Cell>
                      <Table.Cell>
                        {installation.overrides.length
                          ? `${installation.overrides.length} overrides`
                          : "Original source"}
                      </Table.Cell>
                      <Table.Cell>
                        <Flex gap="2">
                          <Button asChild variant="outline" size="sm">
                            <Link href={`/installed/${installation.id}`}>
                              Configure
                            </Link>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={async () => {
                              try {
                                await api(
                                  `/projects/${project?.id}/installations/${installation.id}`,
                                  "PATCH",
                                  { enabled: !installation.enabled },
                                );
                                refresh();
                                notify(
                                  installation.enabled
                                    ? "Module disabled"
                                    : "Module enabled",
                                );
                              } catch (error) {
                                report(error);
                              }
                            }}
                          >
                            {installation.enabled ? "Disable" : "Enable"}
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
              title={project ? "Add your first module" : "Select a project"}
              description="Install a published module from the registry to extend this workspace."
              action={
                <Button asChild>
                  <Link href="/registry">Explore modules</Link>
                </Button>
              }
            />
          )}
        </Panel>
      )}
    </>
  );
}
