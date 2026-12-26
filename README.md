# WearDash self-hosted front

A minimal web front for [WearDash](https://weardash.app), the
configurable dashboard app for Wear OS. It runs the pairing relay and a YAML
config editor on your own server, so your configuration and secrets never
leave your network.

What it does:

- **Pairing relay.** The watch shows a one-time code. The encryption key is
  derived from that code in your browser and on the watch (Argon2id). The
  relay only stores encrypted boxes, in memory, for a few minutes.
- **YAML editor with validation.** The full WearDash format rules run as you
  type: errors block sending, warnings point at likely mistakes. The JSON
  Schema is included under `public/schema/` and works with
  `yaml-language-server` in editors. The rules checked are those of the Wear
  OS app.
- **Secrets.** Token values and mTLS `.p12` files are encrypted in the
  browser and stored only on the watch.

The hosted platform at weardash.app additionally provides a visual
editor with drag & drop and live watch previews. The watch app is distributed
through the Play Store.

## Run

```sh
docker compose up -d          # http://<host>:3001
PORT=8080 docker compose up -d   # pick another host port
```

Or without Docker (Node 20+, [pnpm](https://pnpm.io)):

```sh
pnpm install
pnpm build
pnpm start   # http://localhost:3000
```

**Zero configuration.** There are no environment variables and no database.
The relay keeps its channels in memory on purpose: a pairing session lives 30
minutes, a restart drops in-flight pairings and nothing else — starting over
takes the time of typing a new code.

Then, on the watch: Settings → set **Pairing server** to your server's
address, open **Link to editor**, and type the code it shows into this page.

## What a config looks like

```yaml
# yaml-language-server: $schema=/schema/weardash-config.schema.json
version: 1
sources:
  temp:
    url: "https://api.example.com/temperature.json"
    refresh: 60
screens:
  - id: home
    label: Home
    root:
      type: column
      children:
        - { type: text, value: "{{ round(temp.value, 1) }}°", size: 24 }
```

The editor validates as you type; the schema line gives you the same
completions and checks in VS Code and friends.

## Development

```sh
pnpm install
pnpm dev     # http://localhost:3000
pnpm test
```

`lib/validate`, `lib/crypto` and `lib/relay.ts` are vendored from the
WearDash platform and kept in sync at release time. The config format is
versioned (`version: 1`) and described by the JSON Schema.

## License

[AGPL-3.0](LICENSE)
