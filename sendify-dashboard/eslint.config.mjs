import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  { ignores: [".next/**", "convex/_generated/**", "next-env.d.ts"] },
  ...compat.extends("next/core-web-vitals"),
  {
    rules: {
      // Too noisy for now — enable gradually
      "no-unused-vars": "off",
      "react/no-unescaped-entities": "off",
      // Warn on console.log in dev, error in CI
      "no-console": ["warn", { allow: ["warn", "error"] }]
    }
  }
];

export default eslintConfig;
