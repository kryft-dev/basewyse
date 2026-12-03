# Basewyse

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="design/logo/final/svg/basewyse-lockup-white.svg">
  <img alt="basewyse" src="design/logo/final/svg/basewyse-lockup-ink.svg" height="56">
</picture>

The open-source app small agencies run on. One place for the whole flow, from sales to projects: deals and clients, projects and tasks, chat with your team and your clients, invoices and the books, and a portal where clients see their side of it.

Basewyse is early and under active development. Nothing here is ready to use yet.

## Run it yourself

You need Docker.

```sh
cp .env.example .env   # then change the password in it
docker compose up -d
```

Open http://localhost:3000.

## Develop

Basewyse uses [Vite+](https://viteplus.dev). Install `vp`, then:

```sh
vp install
vp run dev
```

See [AGENTS.md](AGENTS.md) for the layout and commands, [CONTEXT.md](CONTEXT.md) for the words the app uses, and [docs/adr](docs/adr) for why things are the way they are.

## Licence

The core is licensed under the [GNU AGPL v3](LICENSE). Code in [`ee/`](ee) is under a separate [commercial licence](ee/LICENSE) and needs a paid Basewyse licence to use. Basewyse is made by [Kryft](https://kryft.dev).
