# G99 read-only abilities for Novamira

`g99-read-abilities.php` adds seven read-only WordPress Abilities to a client site
that has Novamira. Novamira's MCP server lists them, so the build tool (or a
person) can read what WordPress really holds after an edit instead of guessing
from the rendered page.

| Ability | Answers |
|---|---|
| `g99-read/deploy-status` | Which commit the g99 plugin last deployed, the latest deploy's state, repo and branch |
| `g99-read/menus` | Every menu (or one) as a tree: title, URL, order, children |
| `g99-read/post` | One post/page/portfolio item/template by `id`, `path` or `slug`: status, template, featured image, Elementor info |
| `g99-read/posts` | Posts of a type with status and slug, newest first |
| `g99-read/elementor-elements` | Elements of a document by `ids`, by `text` they show, or by `widget_type`; their words, settings, ancestors, embedded templates |
| `g99-read/media` | Media files by file name or title |
| `g99-read/render-check` | For up to 10 texts: in the saved data? in Elementor's render? on the live page? past the cache? plus a plain reading |

Nothing here writes, takes code or file paths from the caller, or returns a
credential. Callbacks are named functions and are offered to Novamira's read
mode (`novamira_read_mode_abilities`, optional), so they keep working on a
connection an administrator has put in read mode.

## Connect a site (installs the abilities)

One manual step per site, by someone with WordPress admin access:

1. Install and activate the Novamira plugin.
2. Users → your admin user → Application Passwords → add one named
   `G99 build tool`.

Then open `/novamira` in the build tool (by URL; it is not in the menu), paste one site per
line (`https://site.gogroth.com, Onboarding, abcd efgh ijkl mnop qrst uvwx`) and
press Connect. The page also lists connected sites with Re-check and Forget.

Or call the API (admin key required, as for all `/api/*`):

```
POST /api/novamira/connect   {"siteUrl": "https://site.gogroth.com", "username": "<wp user>", "appPassword": "<app password>"}
```

It signs in, installs (or upgrades) `g99-read-abilities.php` with the checks
below, confirms the site answers `g99-read/deploy-status`, and only then saves
the connection, with the password encrypted under `NOVAMIRA_SECRET_KEY`.

| Route | Does |
|---|---|
| `GET /api/novamira/sites` | Connections (never the password) and this build's abilities version |
| `POST /api/novamira/connect` | Verify, install, save |
| `POST /api/novamira/connect-many` `{sites: [...]}` | Many sites at once (two at a time); each succeeds or fails on its own |
| `POST /api/novamira/ensure` `{siteUrl, force?}` | Re-check; upgrade when this build's file is newer |
| `POST /api/novamira/read` `{siteUrl, ability, params}` | Run one `g99-read/*` ability (nothing else is allowed) |
| `DELETE /api/novamira/site?siteUrl=` | Forget a connection |

**Sites already in your Claude configs:** `node scripts/novamira-connect-from-claude.js`
lists every site with a Novamira login in Claude Desktop's or Claude Code's config
(no passwords shown); add `--send` to connect them all to the build tool
(`--tool <url>`, `--only host1,host2`). The passwords go from your machine to the
build tool only.

## In an edit run (`run.js`)

On a connected site, `server.js` runEdit uses it twice. A site that is not
connected (or a read that fails) runs exactly as before.

1. **Plan the edit:** `readSite()` reads every menu and the pages the request
   links to (type, status, featured image, shared templates shown). `factsText()`
   adds that to the planner's prompt as "WHAT WORDPRESS HOLDS", including the
   rule that "all locations" means every menu that has the item. The menus are
   kept as the "before".
2. **Sync registry (after deploy), before the browser check:** `verify()`
   decides menu changes (remove/add/move/rename, before vs after, every menu
   that has the parent; all of them when the request says all/every) and
   exact-word items (`g99-read/render-check`). Their result is `how:
   "wordpress"` and a "not done" fails the run like a browser miss. Everything
   else goes to the browser check as before.

Code: `run.js` (tests: `test-novamira-run.js`), `client.js` (MCP over HTTP), `install.js`, `store.js` (encrypted,
`migrations/023-novamira-connections.sql`), `index.js`, `routes.js`; tests in
`test-novamira.js`.

## Install by hand

The file lives in Novamira's sandbox, which loads every `*.php` there on each
request. A fatal error in any sandbox file puts all of them in safe mode, so
check the syntax before the file gets a `.php` name (`install.js` does exactly
this):

1. `novamira/create-upload-link` with path
   `wp-content/novamira-sandbox/tmp/g99-read-abilities.php.txt`, then
   `curl -X PUT -H "X-Novamira-Upload-Token: …" --data-binary @lib/novamira/g99-read-abilities.php <upload_url>`.
2. `novamira/execute-php`: `token_get_all(file_get_contents($tmp), TOKEN_PARSE)`;
   on success `copy()` it to `wp-content/novamira-sandbox/g99-read-abilities.php`
   and delete the `.txt`.
3. Check: `g99-read/deploy-status` answers through `execute-ability`, and
   `wp-content/novamira-sandbox/.crashed` does not exist.

Update the same way; bump `G99_READ_ABILITIES_VERSION` when the file changes.

Installed: Gentle Giant Care (16 Nov 2026, 1.0.0 by hand; the first connect
upgrades it to 1.1.0, which reports its version).
