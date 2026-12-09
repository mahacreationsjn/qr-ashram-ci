import nextConfig from "eslint-config-next";

const config = [
  ...nextConfig,
  {
    ignores: ["tests/**"],
  },
  {
    files: ["src/app/dashboard/**/*-upload.tsx"],
    rules: {
      "@next/next/no-img-element": "off",
    },
  },
];

export default config;
