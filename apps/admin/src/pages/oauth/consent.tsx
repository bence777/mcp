import { useState } from "react";
import { useRouter } from "next/router";
import { Box, Button, Heading, Stack, Text } from "@chakra-ui/react";
import { api, useResource } from "../../lib/api";
import { ErrorNotice, Loading, Select } from "../../components/ui";
interface Consent {
  id: string;
  clientName: string;
  redirectUri: string;
  scopes: string[];
  projects: { id: string; name: string; scopes: string[] }[];
}
export default function ConsentPage() {
  const router = useRouter(),
    request =
      typeof router.query.request === "string" ? router.query.request : "";
  const resource = useResource<Consent>(
    request ? `/oauth/requests/${request}` : null,
  );
  const [projectId, setProjectId] = useState(""),
    [disabled, setDisabled] = useState<string[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const project =
    resource.data?.projects.find((p) => p.id === projectId) ??
    resource.data?.projects[0];
  const scopes =
    resource.data?.scopes.filter((s) => project?.scopes.includes(s)) ?? [];
  async function decide(allow: boolean) {
    if (allow && !project) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<{ redirect: string }>("/oauth/consent", "POST", {
        requestId: request,
        ...(project ? { projectId: project.id } : {}),
        scopes: scopes.filter((s) => !disabled.includes(s)),
        allow,
      });
      window.location.assign(result.redirect);
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  }
  return (
    <Box
      maxW="640px"
      mx="auto"
      mt="16"
      p="8"
      bg="var(--panel)"
      border="1px solid var(--border)"
      borderRadius="xl"
    >
      <Heading mb="4">Connect an AI client</Heading>
      <ErrorNotice message={error || resource.error} />
      {resource.loading ? (
        <Loading />
      ) : (
        resource.data && (
          <Stack gap="5">
            <Text>
              <strong>{resource.data.clientName}</strong> requests access to
              your administration workspace.
            </Text>
            <Text fontSize="sm">Callback: {resource.data.redirectUri}</Text>
            <Select
              label="Project to authorize"
              value={project?.id ?? ""}
              onChange={(value) => {
                setProjectId(value);
                setDisabled([]);
              }}
            >
              {resource.data.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
            <Text>Choose the permissions available to this connection:</Text>
            {scopes.map((scope) => (
              <label key={scope}>
                <input
                  type="checkbox"
                  checked={!disabled.includes(scope)}
                  onChange={(e) =>
                    setDisabled(
                      e.target.checked
                        ? disabled.filter((s) => s !== scope)
                        : [...disabled, scope],
                    )
                  }
                />{" "}
                {scope}
              </label>
            ))}
            <Text color="var(--muted)">
              Only the selected project is accessible. Installation, publication
              and destructive AI operations require a separate human review.
              Access expires after 30 days and can be revoked in AI
              integrations.
            </Text>
            <Button
              loading={busy}
              disabled={!project || !scopes.some((s) => !disabled.includes(s))}
              onClick={() => decide(true)}
            >
              Authorize connection
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => decide(false)}
            >
              Deny
            </Button>
          </Stack>
        )
      )}
    </Box>
  );
}
