import { useState } from "react";
import { useRouter } from "next/router";
import {
  Badge,
  Box,
  Button,
  Checkbox,
  Dialog,
  Flex,
  Grid,
  Heading,
  Input,
  Portal,
  Stack,
  Table,
  Text,
} from "@chakra-ui/react";
import { api, useResource } from "../../lib/api";
import type { RegistryModule, Version } from "../../lib/types";
import { useWorkspace } from "../../components/workspace";
import {
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  Select,
  Status,
  date,
  notify,
  report,
} from "../../components/ui";
export default function ModuleDetails() {
  const router = useRouter(),
    slug = typeof router.query.slug === "string" ? router.query.slug : "";
  const registryModule = useResource<RegistryModule>(
      slug ? `/registry/${slug}` : null,
    ),
    versions = useResource<Version[]>(
      slug ? `/registry/${slug}/versions` : null,
    );
  const { project } = useWorkspace();
  const [selection, setSelection] = useState(""),
    [open, setOpen] = useState(false),
    [approved, setApproved] = useState(false),
    [busy, setBusy] = useState(false),
    [reason, setReason] = useState("");
  const current =
    versions.data?.find((v) => v.version === selection) ??
    versions.data?.find((v) => v.status === "PUBLISHED") ??
    versions.data?.[0];
  async function action(path: string, body: unknown, message: string) {
    setBusy(true);
    try {
      await api(path, "POST", body);
      versions.refresh();
      registryModule.refresh();
      notify(message);
      return true;
    } catch (error) {
      report(error);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="Module registry"
        title={registryModule.data?.name ?? "Module details"}
        description={registryModule.data?.description}
      />
      <ErrorNotice
        message={registryModule.error ?? versions.error}
        retry={() => {
          registryModule.refresh();
          versions.refresh();
        }}
      />
      {registryModule.loading ? (
        <Loading />
      ) : (
        registryModule.data && (
          <Grid templateColumns={{ base: "1fr", xl: "1.6fr 1fr" }} gap="6">
            <Stack gap="6">
              <Panel>
                <Flex gap="3" mb="5">
                  <Badge variant="outline">{registryModule.data.type}</Badge>
                  <Status value={registryModule.data.status} />
                </Flex>
                <Heading size="lg" mb="5">
                  Documentation
                </Heading>
                <Box as="pre" color="var(--muted)">
                  {registryModule.data.documentation ||
                    "No documentation registered."}
                </Box>
              </Panel>
              <Panel>
                <Heading size="lg" mb="5">
                  Version history
                </Heading>
                {versions.data?.length ? (
                  <Table.Root>
                    <Table.Header>
                      <Table.Row bg="transparent">
                        <Table.ColumnHeader>Version</Table.ColumnHeader>
                        <Table.ColumnHeader>Status</Table.ColumnHeader>
                        <Table.ColumnHeader>Verification</Table.ColumnHeader>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {versions.data.map((v) => (
                        <Table.Row key={v.id} bg="transparent">
                          <Table.Cell>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => setSelection(v.version)}
                            >
                              v{v.version}
                            </Button>
                            <Text fontSize="12px" color="var(--muted)">
                              {date(v.createdAt)}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>
                            <Status value={v.status} />
                          </Table.Cell>
                          <Table.Cell>
                            <Status value={v.validationStatus} />
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table.Root>
                ) : (
                  <Empty
                    title="No versions"
                    description="Register a version to continue."
                  />
                )}
              </Panel>
            </Stack>
            <Stack gap="6">
              {current && (
                <Panel>
                  <Heading size="lg" mb="5">
                    Install a version
                  </Heading>
                  <Stack gap="5">
                    <Select
                      label="Module version"
                      value={current.version}
                      onChange={setSelection}
                    >
                      {versions.data?.map((v) => (
                        <option key={v.id} value={v.version}>
                          v{v.version} · {v.status.toLowerCase()}
                        </option>
                      ))}
                    </Select>
                    <Box>
                      <Text fontSize="13px" color="var(--muted)" mb="2">
                        Target project
                      </Text>
                      <Text>{project?.name ?? "Create a project first"}</Text>
                    </Box>
                    <Button
                      loading={busy}
                      disabled={!project || current.status !== "PUBLISHED"}
                      onClick={() =>
                        action(
                          `/projects/${project?.id}/installations`,
                          { slug, version: current.version, configuration: {} },
                          "Module installed",
                        )
                      }
                    >
                      Install in project
                    </Button>
                    <Flex gap="2" wrap="wrap">
                      <Button
                        loading={busy}
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            const result = await api<{
                              valid: boolean;
                              tests: { passed: boolean }[];
                            }>(
                              `/registry/${slug}/versions/${current.version}/validate`,
                              "POST",
                              {},
                            );
                            notify(
                              `${result.valid ? "Validation passed" : "Validation failed"} · ${result.tests.filter((t) => t.passed).length} passing tests`,
                            );
                          } catch (error) {
                            report(error);
                          }
                        }}
                      >
                        Validate & test
                      </Button>
                      {current.status === "DRAFT" && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setApproved(false);
                            setOpen(true);
                          }}
                        >
                          Review publication
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            const data = await api(
                              `/registry/${slug}/versions/${current.version}/download`,
                            );
                            const url = URL.createObjectURL(
                              new Blob([JSON.stringify(data, null, 2)], {
                                type: "application/json",
                              }),
                            );
                            const anchor = document.createElement("a");
                            anchor.href = url;
                            anchor.download = `${slug}-${current.version}.json`;
                            anchor.click();
                            URL.revokeObjectURL(url);
                          } catch (error) {
                            report(error);
                          }
                        }}
                      >
                        Download source
                      </Button>
                    </Flex>
                    <Box pt="4" borderTop="1px solid var(--border)">
                      <Text className="eyebrow" mb="3">
                        SHA-256
                      </Text>
                      <Text
                        fontFamily="mono"
                        fontSize="12px"
                        overflowWrap="anywhere"
                      >
                        {current.checksum}
                      </Text>
                      <Text fontSize="13px" color="var(--muted)" mt="4">
                        {current.validationStatus
                          .replaceAll("_", " ")
                          .toLowerCase()}{" "}
                        · core {current.manifest.compatibility.core}
                      </Text>
                    </Box>
                    {current.status === "PUBLISHED" && (
                      <Box pt="3">
                        <Input
                          aria-label="Deprecation reason"
                          placeholder="Reason for deprecation"
                          value={reason}
                          onChange={(e) => setReason(e.target.value)}
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          mt="2"
                          disabled={!reason.trim()}
                          onClick={() =>
                            action(
                              `/registry/${slug}/versions/${current.version}/deprecate`,
                              { reason },
                              "Version deprecated",
                            )
                          }
                        >
                          Deprecate version
                        </Button>
                      </Box>
                    )}
                  </Stack>
                </Panel>
              )}
              <Panel>
                <Heading size="lg" mb="4">
                  Capabilities
                </Heading>
                <Stack gap="3">
                  {registryModule.data.capabilities.map((capability) => (
                    <Text key={capability} color="var(--muted)" fontSize="14px">
                      {capability}
                    </Text>
                  ))}
                </Stack>
                {current && (
                  <>
                    <Heading size="md" mt="6" mb="3">
                      Dependencies
                    </Heading>
                    <Text fontSize="14px" color="var(--muted)">
                      {Object.entries(current.manifest.dependencies)
                        .map(([name, range]) => `${name} ${range}`)
                        .join(", ") || "No module dependencies"}
                    </Text>
                  </>
                )}
              </Panel>
            </Stack>
          </Grid>
        )
      )}
      <Dialog.Root open={open} onOpenChange={(event) => setOpen(event.open)}>
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content bg="var(--panel)" color="var(--fg)" maxW="580px">
              <Dialog.Header>
                <Dialog.Title>
                  Publish {slug} v{current?.version}
                </Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                <Text mb="4">
                  Publishing makes this exact source available for installation
                  for every customer project. Review the downloaded files and
                  validation report first.
                </Text>
                <Text
                  fontSize="12px"
                  fontFamily="mono"
                  overflowWrap="anywhere"
                  mb="5"
                >
                  {current?.checksum}
                </Text>
                <Checkbox.Root
                  checked={approved}
                  onCheckedChange={(event) =>
                    setApproved(event.checked === true)
                  }
                >
                  <Checkbox.HiddenInput />
                  <Checkbox.Control>
                    <Checkbox.Indicator />
                  </Checkbox.Control>
                  <Checkbox.Label>
                    I approve this exact version and checksum and confirm the
                    source contains no personal data, customer data or secrets.
                  </Checkbox.Label>
                </Checkbox.Root>
              </Dialog.Body>
              <Dialog.Footer>
                <Button variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button
                  loading={busy}
                  disabled={!approved}
                  onClick={async () => {
                    if (
                      await action(
                        `/registry/${slug}/versions/${current?.version}/publish`,
                        {
                          approved: true,
                          checksum: current?.checksum,
                        },
                        "Module version published",
                      )
                    )
                      setOpen(false);
                  }}
                >
                  Publish version
                </Button>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </>
  );
}
