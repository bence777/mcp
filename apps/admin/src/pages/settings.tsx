import Link from "next/link";
import { useState } from "react";
import {
  Box,
  Button,
  Flex,
  Grid,
  Heading,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import { API_URL, useResource } from "../lib/api";
import type { Audit } from "../lib/types";
import { useWorkspace } from "../components/workspace";
import {
  Empty,
  ErrorNotice,
  PageTitle,
  Panel,
  Select,
  date,
} from "../components/ui";
export default function Settings() {
  const { project } = useWorkspace(),
    [scope, setScope] = useState("workspace");
  const system = useResource<Record<string, unknown>>("/system"),
    audit = useResource<Audit[]>(
      `/audit-logs?limit=100${scope === "project" && project ? `&projectId=${project.id}` : ""}`,
    );
  return (
    <>
      <PageTitle
        eyebrow="Workspace configuration"
        title="Settings"
        description="Project preferences, local system capabilities and an auditable activity trail."
      />
      <ErrorNotice
        message={system.error ?? audit.error}
        retry={audit.refresh}
      />
      <Grid templateColumns={{ base: "1fr", xl: "1fr 1fr" }} gap="6" mb="7">
        <Panel>
          <Heading size="lg" mb="5">
            Current project
          </Heading>
          {project ? (
            <>
              <Text fontWeight="500">{project.name}</Text>
              <Text color="var(--muted)" mt="2" mb="5">
                /{project.slug}
              </Text>
              <Button asChild variant="outline">
                <Link href={`/projects/${project.id}`}>
                  Edit project settings
                </Link>
              </Button>
            </>
          ) : (
            <Empty
              title="No project selected"
              description="Create or select a project to manage its settings."
            />
          )}
        </Panel>
        <Panel>
          <Heading size="lg" mb="5">
            System & registry
          </Heading>
          <Stack gap="3">
            {system.data &&
              [
                "coreVersion",
                "database",
                "search",
                "storage",
                "transport",
                "authentication",
              ].map((key) => (
                <Flex key={key} justify="space-between" gap="6">
                  <Text color="var(--muted)" fontSize="13px">
                    {key.replace(/([A-Z])/g, " $1")}
                  </Text>
                  <Text textAlign="right" fontSize="13px">
                    {String(system.data?.[key])}
                  </Text>
                </Flex>
              ))}
          </Stack>
          <Text fontSize="13px" color="var(--muted)" mt="5">
            Storage location, API port and allowed admin origin are configured
            in .env. Restart local services after changes.
          </Text>
          <Button asChild variant="ghost" size="sm" mt="3">
            <a
              href={`${API_URL}/openapi.json`}
              target="_blank"
              rel="noreferrer"
            >
              OpenAPI reference
            </a>
          </Button>
        </Panel>
      </Grid>
      <Panel p="0">
        <Flex justify="space-between" align="center" p="6" gap="4">
          <Box>
            <Heading size="lg">Audit log</Heading>
            <Text color="var(--muted)" fontSize="13px" mt="2">
              Most recent 100 events. Record content and credentials are
              excluded.
            </Text>
          </Box>
          <Box maxW="200px">
            <Select label="Audit scope" value={scope} onChange={setScope}>
              <option value="workspace">Entire workspace</option>
              <option value="project" disabled={!project}>
                Current project
              </option>
            </Select>
          </Box>
        </Flex>
        {audit.data?.length ? (
          <Table.ScrollArea>
            <Table.Root>
              <Table.Header>
                <Table.Row bg="transparent">
                  <Table.ColumnHeader px="6">Action</Table.ColumnHeader>
                  <Table.ColumnHeader>Entity</Table.ColumnHeader>
                  <Table.ColumnHeader>Time</Table.ColumnHeader>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {audit.data.map((event) => (
                  <Table.Row key={event.id} bg="transparent">
                    <Table.Cell px="6" py="4">
                      {event.action}
                    </Table.Cell>
                    <Table.Cell
                      fontFamily="mono"
                      fontSize="12px"
                      color="var(--muted)"
                    >
                      {event.entityId}
                    </Table.Cell>
                    <Table.Cell color="var(--muted)">
                      {date(event.createdAt)}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table.Root>
          </Table.ScrollArea>
        ) : (
          <Empty
            title="No activity yet"
            description="Project, module and AI operations will be recorded here."
          />
        )}
      </Panel>
    </>
  );
}
