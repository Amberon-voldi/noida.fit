import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // lib/zod.ts turns off zod's eval probe (it trips the Content-Security-Policy); import zod from there.
  { files: ["app/**", "components/**", "lib/**", "types/**"], ignores: ["lib/zod.ts"], rules: { "no-restricted-imports": ["error", { paths: [{ name: "zod", message: "Import { z } from \"@/lib/zod\" instead." }] }] } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    ".open-next/**",
    ".wrangler/**",
    "out/**",
    "build/**",
    // Separate local video-generation workspace; excluded from this app/repository.
    "vid-gen/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
