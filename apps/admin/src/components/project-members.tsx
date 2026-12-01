import { useState, type FormEvent } from "react";
import { Button, Flex, Heading, Input, Stack, Text } from "@chakra-ui/react";
import { api, useResource } from "../lib/api";
import { ErrorNotice, Panel, Select, notify } from "./ui";

type Members = {
  role: string;
  members: {
    id: string;
    role: string;
    user: { id: string; email: string; disabled: boolean };
  }[];
};
export function ProjectMembers({ projectId }: { projectId: string }) {
  const { data, refresh } = useResource<Members>(
    `/projects/${projectId}/members`,
  );
  const [email, setEmail] = useState(""),
    [role, setRole] = useState("VIEWER"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  if (!data) return null;
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(`/projects/${projectId}/members`, "POST", { email, role });
      setEmail("");
      refresh();
      notify("Project access updated");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setBusy(true);
    setError("");
    try {
      await api(`/projects/${projectId}/members/${id}`, "DELETE");
      refresh();
      notify("Project access removed");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel mt="6">
      <Heading size="lg" mb="3">
        Project access
      </Heading>
      <Text color="var(--muted)" mb="5">
        Users sign in with their account first. Add their email here to give
        access to this project.
      </Text>
      <ErrorNotice message={error} />
      <form onSubmit={save}>
        <Flex gap="3" wrap="wrap" mb="6" align="end">
          <label>
            Email address
            <Input
              aria-label="Member email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <Select label="Project role" value={role} onChange={setRole}>
            <option value="VIEWER">Viewer</option>
            <option value="EDITOR">Editor</option>
            {data.role === "OWNER" && (
              <>
                <option value="ADMIN">Admin</option>
                <option value="OWNER">Owner</option>
              </>
            )}
          </Select>
          <Button type="submit" loading={busy}>
            Save project access
          </Button>
        </Flex>
      </form>
      <Stack gap="3">
        {data.members.map((member) => (
          <Flex
            key={member.id}
            justify="space-between"
            align="center"
            gap="3"
            wrap="wrap"
          >
            <Text>
              {member.user.email} · {member.role}
              {member.user.disabled ? " · disabled" : ""}
            </Text>
            <Button
              size="sm"
              variant="outline"
              disabled={
                busy ||
                (data.role !== "OWNER" &&
                  ["OWNER", "ADMIN"].includes(member.role))
              }
              onClick={() => void remove(member.id)}
              aria-label={`Remove ${member.user.email}`}
            >
              Remove access
            </Button>
          </Flex>
        ))}
      </Stack>
    </Panel>
  );
}
