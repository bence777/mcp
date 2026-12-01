import { useState } from "react";
import { useRouter } from "next/router";
import {
  Box,
  Button,
  Dialog,
  Flex,
  Grid,
  Heading,
  Portal,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import type { Installation, Version } from "../../lib/types";
import { api, useResource } from "../../lib/api";
import { useWorkspace } from "../../components/workspace";
import {
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  SchemaForm,
  Select,
  Status,
  notify,
  report,
} from "../../components/ui";
export default function InstallationDetails() {
  const router = useRouter(),
    id = typeof router.query.id === "string" ? router.query.id : "",
    { project } = useWorkspace();
  const base =
    project && id ? `/projects/${project.id}/installations/${id}` : null;
  const installation = useResource<Installation>(base),
    sources = useResource<{
      original: Record<string, string>;
      files: Record<string, string>;
      overrides: { filePath: string; original: string; modified: string }[];
    }>(base ? `${base}/files` : null);
  const versions = useResource<Version[]>(
    installation.data
      ? `/registry/${installation.data.moduleVersion.module.slug}/versions`
      : null,
  );
  const [target, setTarget] = useState(""),
    [file, setFile] = useState(""),
    [content, setContent] = useState<string | null>(null),
    [confirm, setConfirm] = useState(false),
    [busy, setBusy] = useState(false);
  const current = installation.data,
    editable = current
      ? [
          ...new Set(
            [
              current.moduleVersion.manifest.entrypoints.admin,
              ...current.moduleVersion.manifest.adminPages.map(
                (page) => page.component,
              ),
            ].filter((path): path is string => !!path?.endsWith(".json")),
          ),
        ]
      : [];
  const selected = editable.includes(file) ? file : (editable[0] ?? "");
  async function action(
    path: string,
    method: string,
    body: unknown,
    message: string,
  ) {
    setBusy(true);
    try {
      await api(path, method, body);
      installation.refresh();
      sources.refresh();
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
        eyebrow={project?.name}
        title={current?.moduleVersion.module.name ?? "Module configuration"}
        description="Configure this installation or customize its declarative views."
        actions={
          current && <Status value={current.enabled ? "enabled" : "disabled"} />
        }
      />
      <ErrorNotice
        message={installation.error ?? sources.error}
        retry={() => {
          installation.refresh();
          sources.refresh();
        }}
      />
      {installation.loading ? (
        <Loading />
      ) : (
        current &&
        base && (
          <Stack gap="6">
            <Grid templateColumns={{ base: "1fr", xl: "1.5fr 1fr" }} gap="6">
              <Panel>
                <Heading size="lg" mb="6">
                  Project configuration
                </Heading>
                <SchemaForm
                  key={current.id + current.moduleVersion.version}
                  schema={current.moduleVersion.manifest.configurationSchema}
                  initial={current.configuration}
                  onSave={async (data) => {
                    await api(base, "PATCH", { configuration: data });
                    installation.refresh();
                    notify("Configuration saved");
                  }}
                />
              </Panel>
              <Stack gap="6">
                <Panel>
                  <Heading size="lg" mb="5">
                    Version management
                  </Heading>
                  <Text color="var(--muted)" mb="5">
                    Installed v{current.moduleVersion.version}
                  </Text>
                  <Select
                    label="Update target"
                    value={target}
                    onChange={setTarget}
                  >
                    <option value="">Choose a published version</option>
                    {versions.data
                      ?.filter(
                        (v) =>
                          v.status === "PUBLISHED" &&
                          v.id !== current.moduleVersion.id,
                      )
                      .map((v) => (
                        <option key={v.id} value={v.version}>
                          v{v.version}
                        </option>
                      ))}
                  </Select>
                  <Flex mt="4" gap="3" wrap="wrap">
                    <Button
                      loading={busy}
                      disabled={!target}
                      onClick={() =>
                        action(
                          `${base}/update`,
                          "POST",
                          { version: target },
                          "Module updated",
                        )
                      }
                    >
                      Update version
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!current.revisions.length}
                      loading={busy}
                      onClick={() =>
                        action(
                          `${base}/rollback`,
                          "POST",
                          {},
                          "Previous version restored",
                        )
                      }
                    >
                      Rollback
                    </Button>
                  </Flex>
                  <Text fontSize="13px" color="var(--muted)" mt="4">
                    Local overrides are preserved. Conflicting upstream changes
                    stop the update.
                  </Text>
                </Panel>
                <Panel>
                  <Heading size="lg" mb="4">
                    Installation lifecycle
                  </Heading>
                  <Button
                    variant="outline"
                    mr="3"
                    onClick={() =>
                      action(
                        base,
                        "PATCH",
                        { enabled: !current.enabled },
                        current.enabled ? "Module disabled" : "Module enabled",
                      )
                    }
                  >
                    {current.enabled ? "Disable module" : "Enable module"}
                  </Button>
                  <Button variant="ghost" onClick={() => setConfirm(true)}>
                    Uninstall
                  </Button>
                  <Text fontSize="13px" color="var(--muted)" mt="4">
                    Uninstall retains module records. Remove page components and
                    dependent modules first.
                  </Text>
                </Panel>
              </Stack>
            </Grid>
            {editable.length > 0 && (
              <Panel>
                <Flex justify="space-between" gap="4" mb="5" wrap="wrap">
                  <Box>
                    <Heading size="lg">Local view overrides</Heading>
                    <Text color="var(--muted)" fontSize="14px" mt="2">
                      These changes apply only to {project?.name}.
                    </Text>
                  </Box>
                  <Box minW="260px">
                    <Select
                      label="Override file"
                      value={selected}
                      onChange={(value) => {
                        setFile(value);
                        setContent(null);
                      }}
                    >
                      {editable.map((path) => (
                        <option key={path}>{path}</option>
                      ))}
                    </Select>
                  </Box>
                </Flex>
                <Grid templateColumns={{ base: "1fr", xl: "1fr 1fr" }} gap="5">
                  <Box>
                    <Text className="eyebrow" mb="3">
                      Registry original
                    </Text>
                    <Textarea
                      aria-label="Original file"
                      fontFamily="mono"
                      rows={15}
                      readOnly
                      value={sources.data?.original[selected] ?? ""}
                    />
                  </Box>
                  <Box>
                    <Text className="eyebrow" mb="3">
                      Project version
                    </Text>
                    <Textarea
                      aria-label="Local file content"
                      fontFamily="mono"
                      rows={15}
                      value={content ?? sources.data?.files[selected] ?? ""}
                      onChange={(event) => setContent(event.target.value)}
                    />
                  </Box>
                </Grid>
                <Flex mt="5" gap="3">
                  <Button
                    loading={busy}
                    onClick={() =>
                      action(
                        `${base}/overrides`,
                        "PUT",
                        {
                          filePath: selected,
                          content:
                            content ?? sources.data?.files[selected] ?? "",
                        },
                        "Local override saved",
                      )
                    }
                  >
                    Save local override
                  </Button>
                  <Button
                    variant="outline"
                    disabled={
                      !current.overrides.some((o) => o.filePath === selected)
                    }
                    onClick={async () => {
                      if (
                        await action(
                          `${base}/overrides`,
                          "DELETE",
                          { filePath: selected },
                          "Original view restored",
                        )
                      )
                        setContent(null);
                    }}
                  >
                    Reset override
                  </Button>
                </Flex>
                {sources.data?.overrides.map((diff) => (
                  <Text
                    key={diff.filePath}
                    color="var(--muted)"
                    fontSize="13px"
                    mt="4"
                  >
                    Modified: {diff.filePath} ·{" "}
                    {diff.original.split("\n").length} original lines /{" "}
                    {diff.modified.split("\n").length} local lines. Compare both
                    versions above.
                  </Text>
                ))}
              </Panel>
            )}
          </Stack>
        )
      )}
      <Dialog.Root
        open={confirm}
        onOpenChange={(event) => setConfirm(event.open)}
      >
        <Portal>
          <Dialog.Backdrop />
          <Dialog.Positioner>
            <Dialog.Content bg="var(--panel)">
              <Dialog.Header>
                <Dialog.Title>Uninstall this module?</Dialog.Title>
              </Dialog.Header>
              <Dialog.Body>
                Local configuration and overrides will be removed. Existing
                collection records will be retained.
              </Dialog.Body>
              <Dialog.Footer>
                <Button variant="outline" onClick={() => setConfirm(false)}>
                  Cancel
                </Button>
                <Button
                  loading={busy}
                  onClick={async () => {
                    if (
                      base &&
                      (await action(
                        base,
                        "DELETE",
                        undefined,
                        "Module uninstalled",
                      ))
                    )
                      void router.push("/installed");
                  }}
                >
                  Uninstall module
                </Button>
              </Dialog.Footer>
            </Dialog.Content>
          </Dialog.Positioner>
        </Portal>
      </Dialog.Root>
    </>
  );
}
