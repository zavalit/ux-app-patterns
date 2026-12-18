import ts from "typescript-eslint";
import svelte from "eslint-plugin-svelte";
export default ts.config(
  {
    ignores: [
      ".venv/**",
      "**/dist/**",
      "**/.astro/**",
      "**/node_modules/**",
      "**/generated/**",
      "storybook-static/**",
      "test-results/**",
      "vendor/**",
      "playwright-report/**",
    ],
  },
  ...ts.configs.recommended,
  ...svelte.configs["flat/recommended"],
  {
    files: ["**/*.svelte"],
    languageOptions: { parserOptions: { parser: ts.parser } },
    rules: { "svelte/require-each-key": "error" },
  },
);
