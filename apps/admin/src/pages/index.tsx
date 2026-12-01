import Link from "next/link";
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
import { useResource } from "../lib/api";
import type { Audit, Version } from "../lib/types";
import {
  date,
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  Status,
} from "../components/ui";
export default function Overview() {
  const { data, error, loading, refresh } = useResource<{
    projects: number;
    modules: number;
    installations: number;
    activity: Audit[];
    versions: Version[];
  }>("/overview");
  return (
    <>
      <PageTitle
        eyebrow="Your application platform"
        title="Workspace overview"
        description="Reusable modules. Independent projects. Room to evolve."
        actions={
          <Button asChild>
            <Link href="/projects">Create a project</Link>
          </Button>
        }
      />
      <ErrorNotice message={error} retry={refresh} />
      {loading ? (
        <Loading />
      ) : (
        data && (
          <>
            <Grid
              templateColumns={{ base: "1fr", md: "repeat(3, 1fr)" }}
              gap="5"
              mb="8"
            >
              {[
                [
                  "Projects",
                  data.projects,
                  "Isolated application workspaces",
                  "/projects",
                ],
                [
                  "Registry modules",
                  data.modules,
                  "Reusable building blocks",
                  "/registry",
                ],
                [
                  "Installed modules",
                  data.installations,
                  "Across all your projects",
                  "/installed",
                ],
              ].map(([label, count, description, href]) => (
                <Panel key={label}>
                  <Flex justify="space-between" align="center">
                    <Text color="var(--muted)" fontSize="14px">
                      {label}
                    </Text>
                    <Box
                      w="6px"
                      h="6px"
                      bg="var(--border)"
                      borderRadius="full"
                    />
                  </Flex>
                  <Heading
                    fontSize="46px"
                    fontWeight="400"
                    letterSpacing="-2px"
                    mt="5"
                    mb="4"
                  >
                    {count}
                  </Heading>
                  <Flex justify="space-between" gap="3" align="center">
                    <Text color="var(--muted)" fontSize="13px">
                      {description}
                    </Text>
                    <Button asChild size="xs" variant="ghost">
                      <Link href={String(href)}>View</Link>
                    </Button>
                  </Flex>
                </Panel>
              ))}
            </Grid>
            <Grid templateColumns={{ base: "1fr", xl: "1.35fr 1fr" }} gap="6">
              <Panel>
                <Flex justify="space-between" align="center" mb="6">
                  <Heading size="lg" fontWeight="500">
                    Recent activity
                  </Heading>
                  <Button asChild size="sm" variant="ghost">
                    <Link href="/settings">Audit log</Link>
                  </Button>
                </Flex>
                {data.activity.length ? (
                  <Stack gap="0">
                    {data.activity.map((item, i) => (
                      <Flex
                        key={item.id}
                        py="4"
                        borderTop={i ? "1px solid var(--border)" : undefined}
                        justify="space-between"
                        gap="4"
                      >
                        <Box>
                          <Text fontSize="14px" textTransform="capitalize">
                            {item.action
                              .replaceAll(".", " ")
                              .replaceAll("_", " ")}
                          </Text>
                          <Text
                            fontSize="12px"
                            color="var(--muted)"
                            mt="1"
                            fontFamily="mono"
                          >
                            {item.entityId.slice(0, 8)}
                          </Text>
                        </Box>
                        <Text
                          fontSize="12px"
                          color="var(--muted)"
                          whiteSpace="nowrap"
                        >
                          {date(item.createdAt)}
                        </Text>
                      </Flex>
                    ))}
                  </Stack>
                ) : (
                  <Empty
                    title="A fresh workspace"
                    description="Create a project or register a module to begin."
                  />
                )}
              </Panel>
              <Stack gap="6">
                <Panel>
                  <Heading size="lg" fontWeight="500" mb="6">
                    Latest versions
                  </Heading>
                  {data.versions.length ? (
                    <Table.Root variant="line">
                      <Table.Body>
                        {data.versions.map((version) => (
                          <Table.Row key={version.id} bg="transparent">
                            <Table.Cell px="0" py="4">
                              <Link href={`/registry/${version.module?.slug}`}>
                                <Text fontWeight="500">
                                  {version.module?.name}
                                </Text>
                                <Text
                                  fontSize="12px"
                                  color="var(--muted)"
                                  mt="1"
                                >
                                  v{version.version}
                                </Text>
                              </Link>
                            </Table.Cell>
                            <Table.Cell textAlign="right" px="0">
                              <Status value={version.status} />
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table.Root>
                  ) : (
                    <Empty
                      title="No modules registered"
                      description="Register an SDK module or seed the reference drafts."
                      action={
                        <Button asChild variant="outline">
                          <Link href="/registry">Open registry</Link>
                        </Button>
                      }
                    />
                  )}
                </Panel>
                <Panel>
                  <Text className="eyebrow" mb="4">
                    Reuse before generate
                  </Text>
                  <Heading size="xl" fontWeight="500" lineHeight="1.5" mb="3">
                    Your next feature might already exist.
                  </Heading>
                  <Text
                    color="var(--muted)"
                    fontSize="14px"
                    lineHeight="1.8"
                    mb="5"
                  >
                    Search the local registry, install a version, and make it
                    your own. Project changes stay with your project.
                  </Text>
                  <Button asChild variant="outline">
                    <Link href="/registry">Explore the registry</Link>
                  </Button>
                </Panel>
              </Stack>
            </Grid>
          </>
        )
      )}
    </>
  );
}
