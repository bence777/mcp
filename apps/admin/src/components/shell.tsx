import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/router";
import { useTheme } from "next-themes";
import {
  Badge,
  Box,
  Button,
  Flex,
  Heading,
  Stack,
  Text,
} from "@chakra-ui/react";
import { useWorkspace } from "./workspace";
import { Select } from "./ui";
import { api, useResource } from "../lib/api";
import type { Navigation } from "../lib/types";
const links = [
  ["/", "Overview"],
  ["/projects", "Projects"],
  ["/registry", "Registry"],
  ["/installed", "Installed modules"],
  ["/ai-integration", "AI integrations"],
  ["/settings", "Settings"],
];
export function Shell({ children }: { children: ReactNode }) {
  const { project, projects, selectProject } = useWorkspace(),
    router = useRouter(),
    { resolvedTheme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const { data: nav } = useResource<Navigation[]>(
    project ? `/projects/${project.id}/admin-navigation` : null,
  );
  const { data: health, error: healthError } = useResource<{ status: string }>(
    "/health",
  );
  const title =
    links.find(([path]) =>
      path === "/"
        ? router.pathname === path
        : router.pathname.startsWith(path),
    )?.[1] ?? "Module workspace";
  function item(href: string, label: string) {
    const active =
      href === "/" ? router.asPath === "/" : router.asPath.startsWith(href);
    return (
      <Button
        key={href}
        asChild
        variant="ghost"
        justifyContent="start"
        fontWeight={active ? "500" : "400"}
        bg={active ? "var(--active)" : "transparent"}
        color={active ? "var(--fg)" : "var(--muted)"}
        border="1px solid"
        borderColor={active ? "var(--border)" : "transparent"}
        h="43px"
        onClick={() => setOpen(false)}
      >
        <Link href={href} aria-current={active ? "page" : undefined}>
          {label}
        </Link>
      </Button>
    );
  }
  return (
    <Flex minH="100vh" bg="var(--bg)" color="var(--fg)">
      <Box
        as="aside"
        position="fixed"
        left="0"
        top="0"
        bottom="0"
        w="240px"
        bg="var(--sidebar)"
        borderRight="1px solid var(--border)"
        zIndex="30"
        display={{ base: open ? "flex" : "none", lg: "flex" }}
        flexDirection="column"
        px="5"
        py="7"
      >
        <Link href="/">
          <Flex align="center" gap="3" px="3" mb="10">
            <Box
              bg="var(--fg)"
              color="var(--bg)"
              borderRadius="7px"
              px="2"
              py="0.5"
              fontWeight="600"
              fontSize="22px"
            >
              e
            </Box>
            <Heading size="xl" fontWeight="500" letterSpacing="-0.8px">
              evolving<span style={{ color: "var(--muted)" }}>.</span>
            </Heading>
          </Flex>
        </Link>
        <Text className="eyebrow" px="3" mb="3">
          Workspace
        </Text>
        <Stack gap="1">{links.map(([href, label]) => item(href, label))}</Stack>
        {!!nav?.length && (
          <Box mt="9">
            <Text className="eyebrow" px="3" mb="3">
              Project modules
            </Text>
            <Stack gap="1">
              {nav.map((page) =>
                item(
                  `/modules/${page.installationId}?path=${encodeURIComponent(page.component)}`,
                  page.title,
                ),
              )}
            </Stack>
          </Box>
        )}
        <Box mt="auto" pt="8" px="3">
          <Flex gap="2" align="center">
            <Box
              w="6px"
              h="6px"
              borderRadius="full"
              bg={health ? "green.500" : healthError ? "red.500" : "gray.400"}
            />
            <Text fontSize="13px" color="var(--muted)">
              {health
                ? "Services connected"
                : healthError
                  ? "API unavailable"
                  : "Checking services…"}
            </Text>
          </Flex>
          <Text fontSize="12px" color="var(--muted)" mt="2">
            Core 1.0 · Admin workspace
          </Text>
        </Box>
      </Box>
      <Box ml={{ base: 0, lg: "240px" }} flex="1" minW="0">
        <Flex
          as="header"
          align="center"
          justify="space-between"
          gap="4"
          h="80px"
          px={{ base: "5", md: "10" }}
          borderBottom="1px solid var(--border)"
          bg="var(--panel)"
        >
          <Flex gap="3" align="center">
            <Button
              display={{ lg: "none" }}
              variant="outline"
              size="sm"
              aria-label="Toggle navigation"
              onClick={() => setOpen(!open)}
            >
              Menu
            </Button>
            <Text
              color="var(--muted)"
              fontSize="14px"
              display={{ base: "none", md: "block" }}
            >
              Workspace
            </Text>
            <Text color="var(--border)" display={{ base: "none", md: "block" }}>
              /
            </Text>
            <Text fontSize="14px" display={{ base: "none", sm: "block" }}>
              {title}
            </Text>
          </Flex>
          <Flex gap={{ base: "2", md: "4" }} align="center">
            <Box w={{ base: "145px", md: "210px" }}>
              <Select
                label="Current project"
                value={project?.id ?? ""}
                onChange={selectProject}
              >
                {!projects.length && <option value="">No projects yet</option>}
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </Select>
            </Box>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await api("/auth/logout", "POST");
                window.dispatchEvent(new Event("evolving-auth-expired"));
              }}
            >
              Sign out
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-label="Toggle color mode"
              onClick={() =>
                setTheme(resolvedTheme === "dark" ? "light" : "dark")
              }
            >
              Theme
            </Button>
            <Badge
              variant="outline"
              display={{ base: "none", md: "inline-flex" }}
            >
              ADMIN
            </Badge>
          </Flex>
        </Flex>
        <Box
          as="main"
          maxW="1440px"
          mx="auto"
          px={{ base: "5", md: "10", xl: "12" }}
          py={{ base: "8", md: "10" }}
          id="main-content"
        >
          {children}
        </Box>
      </Box>
    </Flex>
  );
}
