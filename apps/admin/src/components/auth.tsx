import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Box, Button, Heading, Input, Stack, Text } from "@chakra-ui/react";
import { api, setCsrfToken } from "../lib/api";
import { ErrorNotice } from "./ui";
export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"checking" | "login" | "ready">(
      "checking",
    ),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    const expired = () => {
      setCsrfToken("");
      setState("login");
    };
    window.addEventListener("evolving-auth-expired", expired);
    void api<{ csrfToken: string }>("/auth/session")
      .then((result) => {
        setCsrfToken(result.csrfToken);
        setState("ready");
      })
      .catch(() => setState("login"));
    return () => window.removeEventListener("evolving-auth-expired", expired);
  }, []);
  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const values = new FormData(event.currentTarget);
    try {
      const result = await api<{ csrfToken: string }>("/auth/login", "POST", {
        email: values.get("email"),
        password: values.get("password"),
      });
      setCsrfToken(result.csrfToken);
      setState("ready");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (state === "ready") return children;
  return (
    <Box
      maxW="440px"
      mx="auto"
      mt="20"
      p="8"
      bg="var(--panel)"
      border="1px solid var(--border)"
      borderRadius="xl"
    >
      <Heading mb="3">Admin sign in</Heading>
      <Text color="var(--muted)" mb="6">
        Sign in with your Evolving CMS administrator account.
      </Text>
      {state === "checking" ? (
        <Text>Checking session…</Text>
      ) : (
        <form onSubmit={login}>
          <Stack gap="4">
            <label>
              Email
              <Input
                name="email"
                aria-label="Email"
                type="email"
                autoComplete="username"
                required
              />
            </label>
            <label>
              Password
              <Input
                name="password"
                aria-label="Password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
            <ErrorNotice message={error} />
            <Button loading={busy} type="submit">
              Sign in
            </Button>
          </Stack>
        </form>
      )}
    </Box>
  );
}
