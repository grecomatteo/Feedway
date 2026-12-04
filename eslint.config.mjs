// Type-aware linting keeps every TypeScript project of the monorepo in memory (about 2.4 GB in
// October 2026), above Node's default heap on many machines: the `lint` script raises the limit.
import tseslint from 'typescript-eslint'
import security from 'eslint-plugin-security'

// The only modules that may open the system scope (every agency visible). A new system job
// adds its module here explicitly (plan of stage 2, Task 7; spec §6.5).
const RUN_AS_SYSTEM_ALLOWED = [
  'packages/application/src/platform/**',
  'packages/application/src/identity/auth-events.ts',
  'packages/application/src/identity/activation.ts',
  'packages/application/src/identity/bootstrap.ts',
  'packages/application/src/identity/sessions.ts',
  'packages/application/src/identity/retention.ts',
  'packages/application/src/identity/privacy-notice.ts',
  'packages/application/src/accounts/daily.ts',
  'packages/application/src/media/uploads-cleanup.ts',
  'packages/application/src/media/process-turn.ts',
  'packages/application/src/media/public-file.ts',
  // plan 07 Task 7: the destinations due across the agencies, then each in its own scope
  'packages/application/src/posts/publishing/reconcile.ts',
  // plan 07 Scelta 5: the agencies listed, then each one's copies cleaned in its own scope
  'packages/application/src/media/publish-copies-cleanup.ts',
  // plan 11 Task 3: the agencies listed and the platform's rows cleaned; each agency in its scope
  'packages/application/src/maintenance/cleanup.ts',
  // plan 11 Task 3: every agency's files and every person's photos listed, each checked in scope
  'packages/application/src/maintenance/orphans.ts',
  // plan 08 Task 4: a person's notifications are in every agency and in the platform's
  'packages/application/src/notifications/anonymize.ts',
  // plan 08 Task 5: the outbox and the deliveries due, then each delivery in its recipient's scope
  'packages/application/src/notifications/dispatch.ts',
  // plan 08 Task 7: the bots' tokens and the chats, then each answer in its person's scope
  'packages/application/src/notifications/telegram-poll.ts',
  // plan 08 Task 8: who has the digest due now, then each digest in its person's scope
  'packages/application/src/notifications/digest-start.ts',
  // plan 09 P3: the agencies with the plan on, then each one's contents read in its own scope
  'packages/application/src/plan/due-scan.ts',
  // plan 12b Task S2: the agencies listed for the statistics' rounds and scan, each in its scope
  'packages/application/src/insights/collect.ts',
  // plan 10 Task 4: a client's link by its token, then everything in the agency's own scope
  'packages/application/src/sharing/resolve.ts',
  // plan 10 Task M9: a personal token by its hash, then everything in the agency's own scope
  'packages/application/src/agents/api-token-resolve.ts',
  // plan 10 Task M5: an upload link by its token, then everything in the agency's own scope
  'packages/application/src/media/upload-links.ts',
  // plan 09 Task 14: the agencies, then each one's drafts cleaned in its own scope
  'packages/application/src/posts/drafts-cleanup.ts',
]

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.output/**',
      '**/.nuxt/**',
      'design/**',
      '.claude/**',
      'docs/**',
      'coverage/**',
      '**/migrations/**',
      'tools/arch-fixtures/*/**',
      // typed only by the site's generated .nuxt projects; `pnpm typecheck` checks it there
      'apps/site/nuxt.config.ts',
    ],
  },
  ...tseslint.configs.strictTypeChecked,
  security.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['*.ts', '*.mjs'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Nuxt auto-imports are only typed through the generated .nuxt projects (run `nuxt prepare` first)
    files: ['apps/web/server/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: ['./apps/web/.nuxt/tsconfig.server.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // The public site lints against one small project: its .nuxt projects are not prepared here
    // and would load the whole Nuxt type graph a second time (the lint ran out of memory)
    files: ['apps/site/**/*.ts'],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: ['./apps/site/tsconfig.tools.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Contract tests drive a third-party library through loosely typed calls and raw SQL rows.
    files: [
      'packages/infrastructure/src/auth/contract/**/*.ts',
      'apps/web/tests/e2e/passkey-localhost.spec.ts',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
    },
  },
  {
    files: ['**/*.mjs', '**/*.cjs', '**/*.js'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ['packages/domain/**/*.ts', 'packages/application/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Date'][arguments.length=0]",
          message: 'Usa la porta Clock, non new Date().',
        },
        {
          selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
          message: 'Usa la porta Clock, non Date.now().',
        },
        {
          selector: 'TemplateElement[value.raw=/app\\.scope/], Literal[value=/app\\.scope/]',
          message: 'app.scope si imposta solo in UnitOfWork.runAsSystem, nei moduli consentiti.',
        },
      ],
    },
  },
  {
    files: ['packages/application/src/**/*.ts', 'apps/**/*.ts'],
    ignores: ['**/*.test.ts', ...RUN_AS_SYSTEM_ALLOWED],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'runAsSystem',
          message:
            "runAsSystem vede tutte le agenzie: usa uow.run con l'ambito. Solo i moduli elencati in RUN_AS_SYSTEM_ALLOWED possono aprirlo.",
        },
      ],
    },
  },
  {
    // The system scope opens only through UnitOfWork.runAsSystem, the call the rule above
    // restricts: no other product code may set app.scope by hand (ADR 017).
    // (domain and application get the same selector in their own block above: a second
    // no-restricted-syntax here would replace theirs)
    files: ['apps/**/*.ts', 'packages/infrastructure/src/**/*.ts', 'packages/ui/**/*.ts'],
    ignores: [
      '**/*.test.ts',
      'packages/infrastructure/src/db/unit-of-work.ts',
      'packages/*/src/testing/**',
      // the shared helpers of an app's tests, as the test files
      'apps/*/tests/**',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'TemplateElement[value.raw=/app\\.scope/], Literal[value=/app\\.scope/]',
          message:
            'app.scope si imposta solo in UnitOfWork.runAsSystem: usa quello, nei moduli consentiti.',
        },
      ],
    },
  },
  {
    // Test helpers (seeders, the permission table, soft passkeys) never reach the product code.
    files: ['apps/**/*.ts', 'packages/*/src/**/*.ts'],
    ignores: [
      '**/*.test.ts',
      '**/*.spec.ts',
      'apps/*/tests/**',
      'packages/*/src/testing/**',
      'packages/*/src/testing.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@app/*/testing', '@app/*/testing/*'],
              message:
                'I moduli testing servono solo ai test: non importarli nel codice del prodotto.',
            },
            // the shared helpers of an app's tests set the system scope (apps/*/tests/**)
            {
              group: ['**/tests/*', '**/tests/**'],
              message:
                'Gli aiuti dei test servono solo ai test: non importarli nel codice del prodotto.',
            },
          ],
        },
      ],
    },
  },
)
