// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';

/**
 * Wave 7 (ADR-0017): each of these libraries may be imported only by its owner files, so it stays
 * behind one wrapper and out of the initial bundle. Static, type, re-export and dynamic imports.
 */
const MOTION_LIB_OWNERS = [
  { files: ['web/src/lib/gsap/**'], libs: ['gsap'] },
  { files: ['web/src/components/shell/SmoothScroll.tsx'], libs: ['lenis'] },
  { files: ['web/src/components/ambient/{FogBackdrop.tsx,fog*.ts}'], libs: ['vanta', 'three'] },
];

function restrictMotionLibs(allowed = []) {
  const banned = ['gsap', 'lenis', 'vanta', 'three'].filter((lib) => !allowed.includes(lib));
  const names = banned.join('|');
  const message = `${banned.join(', ')}: import only in the owner files (ADR-0017).`;
  return {
    'no-restricted-imports': ['error', { patterns: [{ regex: `^(${names})(/|$)`, message }] }],
    'no-restricted-syntax': [
      'error',
      // esquery cannot take a literal slash inside a regex, hence \\u002F.
      { selector: `ImportExpression[source.value=/^(${names})($|\\u002F)/]`, message },
    ],
  };
}

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/coverage/**',
      'reports/**',
      'android/**',
      'contracts/generated/**',
      'data/**',
      '**/*.d.ts',
      'playwright-report/**',
      'test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Logic must use the injected Clock / seeded RNG (AGENT_GUIDELINES §2).
    files: [
      'backend/src/modules/**/*.ts',
      'backend/src/adapters/**/*.ts',
      'backend/src/websocket/**/*.ts',
    ],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Use the injected Clock.' },
        { object: 'Math', property: 'random', message: 'Use the seeded RNG.' },
      ],
    },
  },
  {
    files: ['web/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks, 'react-refresh': reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    files: [
      'scripts/**/*.{ts,js,mjs}',
      'harness/**/*.ts',
      'contracts/scripts/**/*.ts',
      'backend/src/cli/**/*.ts',
      '**/*.config.{ts,js}',
    ],
    rules: { 'no-console': 'off' },
  },
  {
    // Page scrolling has one owner (design 22.2): a Lenis glide ignores window.scrollTo.
    // Kept to web sources, so it does not replace the Date/Math bans on the backend above.
    files: ['web/src/**/*.{ts,tsx}'],
    ignores: ['web/src/lib/scroll.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'window', property: 'scrollTo', message: 'Use lib/scroll.ts.' },
        { object: 'window', property: 'scrollBy', message: 'Use lib/scroll.ts.' },
      ],
    },
  },
  { rules: restrictMotionLibs() },
  ...MOTION_LIB_OWNERS.map(({ files, libs }) => ({ files, rules: restrictMotionLibs(libs) })),
);
