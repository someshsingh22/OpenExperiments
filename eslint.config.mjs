import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";
import prettier from "eslint-config-prettier";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({ baseDirectory: __dirname });

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  prettier,
  {
    rules: {
      "react-hooks/set-state-in-effect": "off",
    },
  },
  {
    ignores: [
      ".next/**",
      ".next-dev/**",
      ".next-launch/**",
      ".vercel/**",
      ".wrangler/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "mcp-server/**",
      "mcp-worker/**",
    ],
  },
];

export default eslintConfig;
