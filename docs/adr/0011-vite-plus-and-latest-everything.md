# Vite+ and latest everything

The repo is a pnpm monorepo driven by Vite+ (`vp`): Vite, Rolldown, Vitest, Oxlint, Oxfmt and the task runner in one tool, in place of Turborepo and separate lint and format setups. Basewyse runs on the current release of everything (Node 26, React 19, TypeScript 7, Tailwind 4, Expo 58) and carries no fallbacks for anything older. A young codebase is the cheapest place to stay current; when a dependency ships a breaking major, the answer is to upgrade, not to pin.
