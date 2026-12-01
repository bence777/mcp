import type { AppProps } from "next/app";
import Head from "next/head";
import { ChakraProvider, createSystem, defaultConfig } from "@chakra-ui/react";
import { ThemeProvider } from "next-themes";
import "@fontsource-variable/rubik";
import "../styles/globals.css";
import { Shell } from "../components/shell";
import { WorkspaceProvider } from "../components/workspace";
import { AuthGate } from "../components/auth";
import { Notifications } from "../components/ui";
const system = createSystem(defaultConfig, {
  theme: {
    tokens: {
      fonts: {
        body: { value: "'Rubik Variable', sans-serif" },
        heading: { value: "'Rubik Variable', sans-serif" },
      },
    },
  },
});
export default function App({ Component, pageProps, router }: AppProps) {
  const passwordPage = router.pathname === "/auth/confirm";
  const consent = router.pathname === "/oauth/consent";
  return (
    <ChakraProvider value={system}>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
        <Head>
          <title>Evolving · Application workspace</title>
          <meta name="viewport" content="width=device-width, initial-scale=1" />
        </Head>
        <a href="#main-content" className="skip-link">
          Skip to content
        </a>
        {passwordPage ? (
          <Component {...pageProps} />
        ) : (
          <AuthGate>
            {consent ? (
              <Component {...pageProps} />
            ) : (
              <WorkspaceProvider>
                <Shell>
                  <Component {...pageProps} />
                </Shell>
              </WorkspaceProvider>
            )}
          </AuthGate>
        )}
        <Notifications />
      </ThemeProvider>
    </ChakraProvider>
  );
}
