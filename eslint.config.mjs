import tseslint from "typescript-eslint";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/.next-*/**",
      "**/generated/**",
      "**/next-env.d.ts",
      "storage/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  ...tseslint.configs.recommended,
  ...nextVitals.map((config) => ({
    ...config,
    files: ["apps/admin/**/*.{ts,tsx}"],
  })),
  ...nextTs.map((config) => ({
    ...config,
    files: ["apps/admin/**/*.{ts,tsx}"],
  })),
  {
    files: ["apps/admin/**/*.{ts,tsx}"],
    settings: { next: { rootDir: "apps/admin" } },
    rules: {
      "@next/next/no-html-link-for-pages": ["error", "apps/admin/src/pages"],
    },
  },
  { rules: { "@typescript-eslint/no-explicit-any": "error" } },
);
