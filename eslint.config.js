import tseslint from "typescript-eslint";
export default [
  { ignores: ["dist/", "test-data/"] },
  ...tseslint.configs.recommended,
];
