import { useState } from "react";
import {
  Box,
  Button,
  Flex,
  Heading,
  Input,
  Stack,
  Text,
} from "@chakra-ui/react";
import { api, useResource } from "../lib/api";
import { useWorkspace } from "../components/workspace";
import {
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  Status,
  date,
  notify,
  report,
} from "../components/ui";
interface Connection {
  id: string;
  clientName: string;
  scopes: string[];
  revokedAt: string | null;
  expiresAt: string;
  createdAt: string;
}
interface Approval {
  id: string;
  action: string;
  status: string;
  expiresAt: string;
  payload: Record<string, unknown>;
}
interface Tool {
  name: string;
  description: string;
  requiredScope: string;
  inputSchema: unknown;
}
function ConnectionRow({
  connection,
  base,
}: {
  connection: Connection;
  base: string;
}) {
  const [scopes, setScopes] = useState(connection.scopes);
  async function save(revoke = false) {
    try {
      await api(
        `${base}/connections/${connection.id}`,
        "PATCH",
        revoke ? { revoke: true } : { scopes },
      );
      notify(revoke ? "Access revoked" : "Permissions updated");
    } catch (error) {
      report(error);
    }
  }
  const inactive =
    !!connection.revokedAt || new Date(connection.expiresAt) <= new Date();
  return (
    <Box py="5" borderTop="1px solid var(--border)">
      <Flex justify="space-between" gap="3">
        <Heading size="md">{connection.clientName}</Heading>
        <Status value={inactive ? "revoked / expired" : "active"} />
      </Flex>
      <Text fontSize="sm" mt="2">
        Expires {date(connection.expiresAt)}
      </Text>
      <Flex gap="4" wrap="wrap" my="4">
        {connection.scopes.map((scope) => (
          <label key={scope}>
            <input
              type="checkbox"
              disabled={inactive}
              checked={scopes.includes(scope)}
              onChange={(e) =>
                setScopes(
                  e.target.checked
                    ? [...scopes, scope]
                    : scopes.filter((s) => s !== scope),
                )
              }
            />{" "}
            {scope}
          </label>
        ))}
      </Flex>
      <Button
        size="sm"
        variant="outline"
        disabled={inactive}
        onClick={() => save()}
      >
        Save permissions
      </Button>
      <Button ml="3" size="sm" disabled={inactive} onClick={() => save(true)}>
        Revoke access
      </Button>
    </Box>
  );
}
function ApprovalRow({ approval, base }: { approval: Approval; base: string }) {
  const [review, setReview] = useState(false),
    [checked, setChecked] = useState(false),
    [busy, setBusy] = useState(false);
  const draftId =
    approval.action === "publish" &&
    typeof approval.payload.draftId === "string"
      ? approval.payload.draftId
      : "";
  const draft = useResource<{
    bundle: { files: Record<string, string> };
    checksum: string;
  }>(review && draftId ? `${base}/drafts/${draftId}` : null);
  async function decide(allow: boolean) {
    setBusy(true);
    try {
      await api(`${base}/approvals/${approval.id}/decision`, "POST", { allow });
      notify(
        allow
          ? "Approved. Your AI client can now execute this exact operation."
          : "Request denied",
      );
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Box py="5" borderTop="1px solid var(--border)" id={approval.id}>
      <Flex justify="space-between" gap="3">
        <Heading size="md">{approval.action}</Heading>
        <Status value={approval.status} />
      </Flex>
      <Text fontSize="sm" mt="2">
        Expires {date(approval.expiresAt)}
      </Text>
      <Box as="pre" my="4" p="4" bg="var(--bg)">
        {JSON.stringify(approval.payload, null, 2)}
      </Box>
      {approval.status === "PENDING" && (
        <Stack gap="3">
          <Button
            alignSelf="start"
            variant="outline"
            onClick={() => setReview(!review)}
          >
            {review ? "Close review" : "Review exact operation"}
          </Button>
          {review && (
            <>
              <Text>
                {draftId
                  ? "Review every source file below. Publication shares this exact version and checksum with all customers. Confirm that it contains no customer data, personal data, credentials, project-specific settings or secrets."
                  : "Review the exact project operation and payload above. Approval expires in one hour. If the affected installation or record changes, a new review is required."}
              </Text>
              {draft.loading && <Loading />}
              <ErrorNotice message={draft.error} />
              {draft.data &&
                Object.entries(draft.data.bundle.files).map(
                  ([path, content]) => (
                    <details key={path}>
                      <summary>{path}</summary>
                      <Box as="pre" p="4" bg="var(--bg)">
                        {content}
                      </Box>
                    </details>
                  ),
                )}
              <label>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                />{" "}
                I approve this exact operation
                {draftId
                  ? ", version and checksum, and have reviewed the source for private data"
                  : ""}
                .
              </label>
              <Flex gap="3">
                <Button
                  loading={busy}
                  disabled={!checked || (!!draftId && !draft.data)}
                  onClick={() => decide(true)}
                >
                  Approve operation
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => decide(false)}
                >
                  Deny operation
                </Button>
              </Flex>
            </>
          )}
        </Stack>
      )}
    </Box>
  );
}
export default function AiIntegration() {
  const { project } = useWorkspace(),
    base = project ? `/projects/${project.id}` : null;
  const system = useResource<{ mcpUrl: string; transport: string }>("/system"),
    tools = useResource<Tool[]>("/mcp-tools"),
    connections = useResource<Connection[]>(
      base ? `${base}/connections` : null,
    ),
    approvals = useResource<Approval[]>(base ? `${base}/approvals` : null),
    audit = useResource<
      { id: string; action: string; entityId: string; createdAt: string }[]
    >(project ? `/audit-logs?projectId=${project.id}&limit=50` : null);
  const [query, setQuery] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(system.data?.mcpUrl ?? "");
      notify("MCP URL copied");
    } catch (error) {
      report(error);
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="Your AI, your choice"
        title="AI integrations"
        description="Connect your compatible AI chat to this admin workspace through remote MCP."
      />
      <ErrorNotice message={system.error} />
      <Panel mb="6">
        <Heading size="lg" mb="4">
          Remote MCP connection
        </Heading>
        <Flex gap="3" align="center" wrap="wrap">
          <Input
            aria-label="MCP server URL"
            readOnly
            value={system.data?.mcpUrl ?? ""}
            flex="1"
            minW="200px"
          />
          <Button disabled={!system.data} onClick={copy}>
            Copy URL
          </Button>
        </Flex>
        <Text mt="4">
          Transport: Streamable HTTP · Authentication: OAuth with PKCE
        </Text>
        <Text mt="3" color="var(--muted)">
          In an AI service that supports custom remote MCP connectors, add the
          URL above. Follow its sign-in flow, select your project and choose
          permissions. ChatGPT, Claude and other compatible clients handle the
          conversation and tool calls. Availability depends on the client and
          account; these services have not been manually verified here.
        </Text>
        <Text mt="3" color="var(--muted)">
          No model API key or local MCP process is required. The connection can
          manage only authorized admin modules and data. Shared publication and
          destructive AI operations require approval below.
        </Text>
      </Panel>
      <Panel mb="6">
        <Heading size="lg" mb="4">
          Active connections
        </Heading>
        <ErrorNotice message={connections.error} />
        {connections.loading ? (
          <Loading />
        ) : connections.data?.length && base ? (
          connections.data.map((connection) => (
            <ConnectionRow
              key={`${connection.id}/${connection.scopes.join()}`}
              connection={connection}
              base={base}
            />
          ))
        ) : (
          <Text>No AI connections for this project.</Text>
        )}
      </Panel>
      <Panel mb="6">
        <Heading size="lg" mb="4">
          Human approvals
        </Heading>
        <ErrorNotice message={approvals.error} />
        {approvals.loading ? (
          <Loading />
        ) : approvals.data?.length && base ? (
          approvals.data.map((approval) => (
            <ApprovalRow
              key={`${approval.id}/${approval.status}`}
              approval={approval}
              base={base}
            />
          ))
        ) : (
          <Text>No operations awaiting review.</Text>
        )}
        <Button
          mt="4"
          size="sm"
          variant="outline"
          onClick={() => {
            approvals.refresh();
            connections.refresh();
            audit.refresh();
          }}
        >
          Refresh activity
        </Button>
      </Panel>
      <Panel mb="6">
        <Heading size="lg" mb="4">
          AI activity and decisions
        </Heading>
        <ErrorNotice message={audit.error} />
        {audit.data?.map((item) => (
          <Flex
            key={item.id}
            py="3"
            borderTop="1px solid var(--border)"
            justify="space-between"
            gap="3"
          >
            <Text>
              {item.action} · {item.entityId}
            </Text>
            <Text color="var(--muted)" fontSize="sm">
              {date(item.createdAt)}
            </Text>
          </Flex>
        ))}
      </Panel>
      <Panel>
        <Flex justify="space-between" gap="4" wrap="wrap">
          <Heading size="lg">Tool reference</Heading>
          <Input
            maxW="300px"
            placeholder="Find a tool…"
            aria-label="Search MCP tools"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </Flex>
        {tools.data
          ?.filter((t) => `${t.name} ${t.description}`.includes(query))
          .map((tool) => (
            <Box
              key={tool.name}
              mt="5"
              pt="5"
              borderTop="1px solid var(--border)"
            >
              <Text fontFamily="mono">{tool.name}</Text>
              <Text mt="2">{tool.description}</Text>
              <Text mt="2" fontSize="sm" color="var(--muted)">
                Required permission: {tool.requiredScope}
              </Text>
              <details>
                <summary>Input schema</summary>
                <Box as="pre">{JSON.stringify(tool.inputSchema, null, 2)}</Box>
              </details>
            </Box>
          ))}
      </Panel>
    </>
  );
}
