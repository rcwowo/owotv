<div align="center">

![Showcase Card](apps/web/public/static/twitter-card.webp)

# owoTV

A project to archive past VODs from Twitch.

</div>

## About this repo.

owoTV is a self-hosted VOD archive for Twitch streams, complete with chat replay, sorting by date or game, and keyword searching. Videos are embedded from YouTube, and the chat is replayed right alongside them.

This project is open source and available under the [MIT License](LICENSE) - modify it to your heart's content.

## How does it work?

Everything runs on a single Cloudflare Worker, which keeps it _technically_ completely free to host:

- **The site** is built with Astro and served straight from the Worker.
- **The data** lives in D1, and chat logs are stored in R2 in small chunks, so they load as you watch instead of all at once.
- **The API** handles adding and editing VODs. It has public docs at `/api/docs`, so you can build your own integrations.
- **The `owotv` CLI and TUI** do the heavy lifting: downloading chat from Twitch, creating VODs, and uploading everything.

The repo is split into `apps/web` (the site and API), `apps/cli` (the CLI and TUI), and `packages/*` (the shared code between them).

## How do I set this up?

You'll need [Bun](https://bun.sh) and a Cloudflare account.

```sh
# Clone the repo and install dependencies
git clone https://github.com/rcwowo/owotv
cd owotv && bun install

# Create the database and the chat bucket
bunx wrangler d1 create owotv
bunx wrangler r2 bucket create owotv-data
```

Put the `database_id` it gives you into `apps/web/wrangler.jsonc`, then:

```sh
# Set up the database and deploy
bun db:migrate:remote
bun run deploy

# Create a token for yourself
bun owotv token create --name me --role admin --remote

# Make the `owotv` command available anywhere
bun link
```

Now run `owotv` to open the TUI. Add your site URL and token under Instances, add your channel, and start importing streams. Every command also works without the TUI, run `owotv --help` to see them.

If you run more than one site, add each one as an instance and switch between them from the TUI or with `owotv instance use <name>`. Any command also takes `--instance <name>` to target a different site just once.

## How do I make it my own?

The site's name, description, logo, favicon, link preview image, footer, home page layout, and FAQ are all settings, stored in the database. Changing them takes effect right away, with no redeploy. You need an admin token that isn't limited to a channel.

In the TUI, open **Site settings**. From the command line:

```sh
owotv site show                       # See everything
owotv site set name "My TV"           # Change one value
owotv site set logo.image ./logo.svg  # Images can be local files, which get uploaded
owotv site reset logo                 # Back to the default
owotv site edit                       # Edit everything as JSON in $EDITOR
```

`owotv site export site.json` and `owotv site import site.json` back up your settings or copy them to another instance. The exported file links to a JSON Schema, so most editors autocomplete it.

A few things worth knowing:

- **The home page** is a list of sections, top to bottom: `hero` (the newest VOD as a banner), `continue` (VODs the viewer stopped partway through), `vods`, `shows`, `channels`, `games`, `explore`, `faq`, and `text` (your own panel). Each can have its own `title`. Panels (`explore`, `faq`, `text`) sit side by side in pairs. Sections with nothing to show are hidden.
- **Card sections** (`continue`, `vods`, `shows`, `channels`, `games`) take a `layout` of `row` (scrolls sideways) or `grid` (wraps), a `size` of `small`, `medium` or `large`, and a `limit` on how many cards to show. Grids also take `rows`, the most rows to show; how many cards fit in a row depends on the card size and screen width.
- **Continue watching** is filled in by each viewer's browser, so it stays hidden until that viewer has stopped a VOD partway through. Where they are is saved every few seconds while they watch, and opening that VOD again picks up a few seconds before that point, unless the link has a `?t=` time. Watching to the last couple of minutes takes the VOD off the row.
- **Text sections** take a `style`: `default`, or `info`, `notice` or `danger` for a colored callout with an icon. The colors are `--info`, `--notice` and `--danger` in the theme.
- **Text** in the footer tagline, FAQ answers, and text sections can use `[links](https://…)`, `**bold**`, and blank lines between paragraphs. `{name}` and `{year}` are filled in anywhere.
- **Logos** with `logo.monochrome` on are painted in the text color, so a one-color transparent PNG or SVG works in both light and dark themes. Turn it off for a full-color logo. Without a logo image, the site name is shown instead.

Colors and fonts come from the shadcn theme in `apps/web/src/styles/theme.css`.

## How do I modify this?

I will not be providing support for forks of the project, as the license suggests, this project is as-is. But, if there is a bug, please report it either here on GitHub or on Discord, and I will do my best to attend to it.

That being said, development is super easy:

```sh
# Set up a local database
bun db:migrate:local

# Run the test server
bun dev
```
