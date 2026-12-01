import { useEffect, useState, useRef, type FormEvent } from "react";
import { Box, Button, Heading, Input, Stack, Text } from "@chakra-ui/react";
import { api, setCsrfToken } from "../../lib/api";
import { ErrorNotice } from "../../components/ui";

export default function ConfirmPassword() {
  const [tokens, setTokens] = useState<{
    accessToken: string;
    refreshToken: string;
  }>();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const params = new URLSearchParams(window.location.hash.slice(1));
    const accessToken = params.get("access_token"),
      refreshToken = params.get("refresh_token");
    // Fragments are not sent to the server. Clear them before any further navigation.
    window.history.replaceState(null, "", "/auth/confirm");
    queueMicrotask(() => {
      if (accessToken && refreshToken) setTokens({ accessToken, refreshToken });
      else
        setError(
          "This invitation or reset link is invalid or expired. Request a new link from your administrator.",
        );
    });
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!tokens) return;
    const data = new FormData(event.currentTarget);
    if (data.get("password") !== data.get("confirm")) {
      setError("Passwords do not match");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await api<{ csrfToken: string }>(
        "/auth/password",
        "POST",
        { ...tokens, password: data.get("password") },
      );
      setTokens(undefined);
      setCsrfToken(result.csrfToken);
      window.location.replace("/");
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Box
      as="main"
      id="main-content"
      maxW="440px"
      mx="auto"
      mt="20"
      p="8"
      bg="var(--panel)"
      border="1px solid var(--border)"
      borderRadius="xl"
    >
      <Heading mb="3">Set your password</Heading>
      <Text mb="6" color="var(--muted)">
        Choose a password with at least 14 characters to access your CMS
        account.
      </Text>
      <ErrorNotice message={error} />
      {tokens && (
        <form onSubmit={submit}>
          <Stack gap="4">
            <label>
              New password
              <Input
                name="password"
                aria-label="New password"
                type="password"
                minLength={14}
                maxLength={1024}
                autoComplete="new-password"
                required
              />
            </label>
            <label>
              Confirm password
              <Input
                name="confirm"
                aria-label="Confirm password"
                type="password"
                minLength={14}
                maxLength={1024}
                autoComplete="new-password"
                required
              />
            </label>
            <Button type="submit" loading={busy}>
              Save password and sign in
            </Button>
          </Stack>
        </form>
      )}
    </Box>
  );
}

export async function getServerSideProps(
  context: import("next").GetServerSidePropsContext,
) {
  context.res.setHeader("Cache-Control", "no-store");
  context.res.setHeader("Referrer-Policy", "no-referrer");
  return { props: {} };
}
