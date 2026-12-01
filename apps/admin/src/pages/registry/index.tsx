import { useState } from "react";
import Link from "next/link";
import {
  Badge,
  Box,
  Button,
  Flex,
  Grid,
  Heading,
  Input,
  Stack,
  Text,
  Textarea,
} from "@chakra-ui/react";
import { api, useResource } from "../../lib/api";
import type { RegistryModule } from "../../lib/types";
import {
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  Select,
  Status,
  notify,
  report,
} from "../../components/ui";
export default function Registry() {
  const [query, setQuery] = useState(""),
    [type, setType] = useState(""),
    [show, setShow] = useState(false),
    [source, setSource] = useState(""),
    [validation, setValidation] = useState<{
      valid: boolean;
      checksum: string;
      issues: string[];
    } | null>(null),
    [busy, setBusy] = useState(false);
  const { data, error, loading, refresh } = useResource<RegistryModule[]>(
    `/registry?q=${encodeURIComponent(query)}${type ? `&type=${type}` : ""}`,
  );
  async function validate(register = false) {
    setBusy(true);
    try {
      const bundle: unknown = JSON.parse(source);
      const result = await api<{
        valid: boolean;
        checksum: string;
        issues: string[];
      }>("/validation", "POST", bundle);
      setValidation(result);
      if (register && result.valid) {
        await api("/registry/register", "POST", bundle);
        refresh();
        notify("Draft registered");
        setShow(false);
      }
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="Shared building blocks"
        title="Module registry"
        description="Find a capability before creating one. Every published version is immutable."
        actions={
          <Button variant="outline" onClick={() => setShow(!show)}>
            Register a module
          </Button>
        }
      />
      {show && (
        <Panel mb="6">
          <Heading size="lg" mb="3">
            Register source as a draft
          </Heading>
          <Text color="var(--muted)" mb="4">
            Paste a JSON bundle with a files object, or use pnpm module:register
            with a local module directory. Registration does not publish the
            module.
          </Text>
          <Textarea
            aria-label="Module bundle JSON"
            rows={8}
            value={source}
            onChange={(event) => {
              setSource(event.target.value);
              setValidation(null);
            }}
            fontFamily="mono"
            placeholder={'{"files":{"manifest.json":"…","README.md":"…"}}'}
          />
          <Flex mt="4" gap="3">
            <Button loading={busy} variant="outline" onClick={() => validate()}>
              Validate
            </Button>
            <Button
              loading={busy}
              disabled={!validation?.valid}
              onClick={() => validate(true)}
            >
              Register draft
            </Button>
          </Flex>
          {validation && (
            <Box mt="4">
              <Status
                value={validation.valid ? "STATIC_VALIDATED" : "INVALID"}
              />
              <Text
                fontFamily="mono"
                fontSize="12px"
                mt="3"
                overflowWrap="anywhere"
              >
                {validation.checksum}
              </Text>
              {validation.issues.map((issue) => (
                <Text key={issue} fontSize="14px" mt="2">
                  {issue}
                </Text>
              ))}
            </Box>
          )}
        </Panel>
      )}
      <Flex gap="4" mb="7" direction={{ base: "column", md: "row" }}>
        <Input
          placeholder="Search names, capabilities, tags or documentation…"
          aria-label="Search modules"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          bg="var(--panel)"
          size="lg"
        />
        <Box minW="200px">
          <Select value={type} onChange={setType} label="Module type">
            <option value="">All module types</option>
            {["COMPONENT", "FEATURE", "ADMIN", "INTEGRATION"].map((type) => (
              <option key={type}>{type}</option>
            ))}
          </Select>
        </Box>
      </Flex>
      <ErrorNotice message={error} retry={refresh} />
      {loading ? (
        <Loading />
      ) : data?.length ? (
        <>
          <Flex justify="space-between" mb="5">
            <Text fontSize="14px" color="var(--muted)">
              {data.length} modules
            </Text>
            <Text fontSize="13px" color="var(--muted)">
              {query ? "Sorted by lexical relevance" : "Your local registry"}
            </Text>
          </Flex>
          <Grid
            templateColumns={{
              base: "1fr",
              md: "repeat(2, 1fr)",
              xl: "repeat(3, 1fr)",
            }}
            gap="5"
          >
            {data.map((module) => (
              <Panel key={module.id}>
                <Flex justify="space-between" align="center" mb="6">
                  <Badge variant="outline" fontWeight="400">
                    {module.type.toLowerCase()}
                  </Badge>
                  <Status value={module.status} />
                </Flex>
                <Heading size="xl" fontWeight="500" mb="3">
                  <Link href={`/registry/${module.slug}`}>{module.name}</Link>
                </Heading>
                <Text
                  fontSize="14px"
                  color="var(--muted)"
                  lineHeight="1.8"
                  minH="78px"
                >
                  {module.description}
                </Text>
                <Flex gap="2" wrap="wrap" mt="5">
                  {module.tags.slice(0, 4).map((tag) => (
                    <Badge key={tag} variant="subtle" fontWeight="400">
                      {tag}
                    </Badge>
                  ))}
                </Flex>
                <Stack
                  mt="6"
                  pt="5"
                  borderTop="1px solid var(--border)"
                  gap="3"
                >
                  <Flex justify="space-between" align="center">
                    <Text fontSize="13px" color="var(--muted)">
                      {module.installationCount ?? 0} installations
                      {query
                        ? ` · score ${Number(module.score ?? 0).toFixed(3)}`
                        : ""}
                    </Text>
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/registry/${module.slug}`}>View module</Link>
                    </Button>
                  </Flex>
                </Stack>
              </Panel>
            ))}
          </Grid>
        </>
      ) : (
        <Panel>
          <Empty
            title={query ? "No matching modules" : "Your registry is ready"}
            description={
              query
                ? "Try a capability or a shorter search phrase."
                : "Run pnpm db:seed to register the reference drafts, or register your own SDK module."
            }
          />
        </Panel>
      )}
    </>
  );
}
