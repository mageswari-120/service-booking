/** @type {import('@types/eslint').Linter.BaseConfig} */
module.exports = {
  root: true,
  extends: [
    "@remix-run/eslint-config",
    "@remix-run/eslint-config/node",
    "@remix-run/eslint-config/jest-testing-library",
    "prettier",
  ],
  globals: {
    shopify: "readonly"
  },
  settings: {
    // Tests run on Vitest, so eslint-plugin-jest can't detect a Jest install
    // and crashes. Vitest's API matches Jest 29's.
    jest: { version: 29 },
  },
};
