# Making import files with an AI

An import file is one JSON file with one or more consoles: their sections, downloads, presets and texts. You can write it by hand or let an AI write it, and then import it in the panel of the AIO Downloader. This guide is for version 0.1.4 and newer.

## For you: how it works

1. Give this whole file to an AI, best one that can search the web. Copy this text with it and change the first line:

   > Make an import file for the AIO Downloader for these consoles: **Nintendo 3DS and Nintendo DS**.
   > Follow the attached guide exactly. Ask me first if you need to know something, for example which apps I want.
   > Look up every app, every address and every file name on the web. Never invent one. If you cannot check something, leave it out and tell me.
   > Give me the finished JSON as one file, and below it a list of what you could not check.

2. Save the answer as a file, for example `my-consoles.json`.
3. In WordPress, open **AIO Downloader > Consoles** and click **Import**. Choose the file. You can untick what you do not want. Making new consoles needs an AIO admin.
4. Open the new console and click **Check all links**, then **Check file conflicts**. An AI can be wrong about links and file names, and this finds most of it.
5. Click **Open test page**, make a zip and look inside. Are the files where the console expects them?
6. Click **Publish**. Until then, visitors see nothing of it.

If the import says that something is wrong, copy that message to the AI. It names the download and the field.

**Please check yourself:** files that change the console itself (`writesNand`) and files that go to `wad` can break a console if they are for another one. Compare those with a guide you trust.

## For the AI: the format

### Rules

- Answer with valid JSON: no comments, no commas at the end of a list, UTF-8.
- Use only addresses, app names, repositories and file names that you have looked up. If something cannot be checked, leave it out and say so.
- Prefer sources that always give the newest version, in this order: `osc` or `hbas`, then `github`, then `url`. Never use a `url` with a version number in it if there is another way.
- Only add homebrew, tools and files that their makers offer for download themselves. No games, no BIOS files, no keys.
- Never use files for one console on another one. An IOS or WAD for the wrong console can break it, for example one of the Wii on a vWii.
- Everything you leave out gets its default. Leave out what you do not need.

### The file

```text
{ "aio": 2, "consoles": [ { "slug": "...", "data": { ... } }, { "slug": "...", "data": { ... } } ] }
```

| Field | What it is |
| --- | --- |
| `aio` | Always `2`. |
| `slug` | The address name of the console. Small letters and numbers, with single `-` between them, at most 64. Each only once. `wii`, `wii-u`, `vwii` and `switch` have their own built-in tutorial texts, so use these names for those consoles. |
| `data` | The console, see below. |

### `data`: the console

| Field | Default | What it is |
| --- | --- | --- |
| `name` | needed | Shown to visitors, at most 100 characters. |
| `description` | none | One short line under the name, at most 200 characters. Say which console it is not for if people mix them up. |
| `icon` | none | Address of a picture, starts with `https://`. |
| `visible` | `true` | `false` hides the console from the list, even when it is published. |
| `zipName` | `"AIO"` | Name of the zip, without `.zip`. |
| `sdCard` | `false` | `true` adds a button that writes straight to the SD card (Chrome and Edge on a PC). |
| `shopBrowser` | `true` | **Homebrew store API** in the panel: a button that lets visitors add any app of a homebrew store. Without `shopUrl` that is the Open Shop Channel, so it is only for Wii and vWii, and only if the list has an `osc` download. |
| `shopTitle` | `"Browse Open Shop Channel"` | Text on the button for that. |
| `shopUrl` | Open Shop Channel | Address (API) of another homebrew store in exactly the format of the Open Shop Channel. Leave it out. |
| `shopProxy` | `false` | `true` sends the list and the apps of that store through the site, if its server refuses other websites. It needs `shopUrl`. |
| `sections` | needed | The headings, in their order: `[{ "id": "essentials", "name": "Essentials" }]`. A section can also have a dropdown, see below. |
| `models` | `[]` | Only if downloads differ between kinds of this console, then two or more: `[{ "id": "old", "name": "Old 3DS" }, { "id": "new", "name": "New 3DS" }]`. |
| `items` | `[]` | The downloads, in their order. |
| `presets` | `[]` | Buttons that tick several downloads at once. |
| `help` | built-in | Texts of the "I'm lost" tutorial. |

An `id` has small letters, numbers and `-`, starts with a letter or number, and has at most 64 characters. In each list, every `id` is there only once.

### `items`: the downloads

| Field | Default | What it is |
| --- | --- | --- |
| `id` | needed | See above. |
| `name` | needed | At most 100 characters. |
| `section` | needed | The `id` of a section. |
| `sources` | needed | Where the file comes from, see below. |
| `card` | none | The `id` of another download in the same section, to show both on one card with one tick. See below. |
| `description` | none | One short sentence about what it does for the visitor. At most 500 characters, no HTML. |
| `icon` | none | Address of a picture, starts with `https://`. |
| `enabled` | `true` | `false` hides the download. |
| `models` | `[]` | The `id` of each model it works on. Empty means all. |
| `writesNand` | `false` | `true` if the app changes the console itself and not only the SD card. Shows a warning. |
| `warning` | none | A short warning label under the name, at most 60 characters, for example `Only for normal Wii`. |
| `folder` | none | Folder in the zip that everything goes into, for example `wad`. Empty is the main folder of the SD card. |
| `filename` | as downloaded | New name for the file. Only for files that are not unpacked. |
| `skipOuter` | `false` | `true` if the archive has one folder around everything that should not be in the zip. |
| `rules` | keep all | Which files stay, and where they go, see below. |

Several downloads can share one card, for example an app as `.3dsx` and as `.cia`. Make each a download of its own, with its own `name`, `icon`, `sources` and `folder`. The first one has no `card`, and each other one has the `id` of the first one as its `card`. Visitors then see them next to each other with one tick, and get all of them. A preset with one of them has all of them. This needs version 0.1.6.

```text
{ "id": "checkpoint", "name": "Checkpoint", ... }, { "id": "checkpoint-cia", "name": "Checkpoint (CIA)", "card": "checkpoint", ... }
```

The zip is copied to the main folder of the SD card, so the paths in it have to be the ones the console expects, for example `apps/...` on a Wii or `switch/...` on a Switch. Put programs for a PC into `PC Tools/` and the name of the program, in a section of their own.

### `sources`: where a file comes from

Either one source for everyone:

```text
"sources": { "any": { ... } }
```

or, for programs for a PC, one for each system there is. Leave out systems that have none. Do not use `any` together with the others. Visitors then choose their PC above that section.

```text
"sources": { "windows": { ... }, "linux": { ... }, "mac": { ... } }
```

or, if the section has a dropdown, one for each choice there is a file for:

```text
"sources": { "option-eu": { ... }, "option-us": { ... } }
```

Each source has a `type`:

| `type` | Other fields | Use it for |
| --- | --- | --- |
| `osc` | `slug` | Homebrew for Wii and vWii in the Open Shop Channel. The slugs are in <https://hbb1.oscwii.org/api/v4/contents>. |
| `hbas` | `store` (`wiiu` or `switch`), `slug` | Homebrew for Wii U and Switch in the Homebrew App Store. The slug is `name` in <https://wiiu.cdn.fortheusers.org/repo.json> or <https://switch.cdn.fortheusers.org/repo.json>. Use the `rules` of the example below, because these packages have two files that do not belong on the SD card. |
| `github` | `repo` (`owner/name`), `asset`, `prerelease` | A file of the newest release. `asset` is its name, with `*` for the part that changes with each version. It has to fit exactly one file of the release. `prerelease` is `false`, or `true` to also take test versions. |
| `drive` | `fileId` | One file on Google Drive that anyone with the link can open. The id is the long part of its link. |
| `url` | `url`, `proxy`, `fresh` | Any other address that starts with `https://` and gives the file itself, not a web page. |

- `unpack` is there for every type and is `true` if left out: ZIP, 7z, RAR and tar.gz files are unpacked. Use `false` to put the archive itself into the zip. Other files are never changed.
- `proxy` of a `url`: browsers only get a file from another website if that site allows it (CORS). If it does, use `false`, and the file costs the server no traffic. If it does not, or you cannot check it, use `true`. Files on `raw.githubusercontent.com` allow it.
- `fresh` of a `url` is almost always `false`. `true` is only for hosts that keep sending an old version.

### A dropdown for a section

Leave it out in most cases. It is for downloads that are different depending on something the visitor knows, for example the region of the console. It is shown right above the section. Do not use it for the kind of PC or for models, they have their own.

```text
{ "id": "patches", "name": "Patches", "dropdown": { "enabled": true, "name": "Your region", "options": [{ "id": "eu", "name": "Europe" }, { "id": "us", "name": "USA" }] } }
```

- `enabled` has to be `true`, `name` is the text in front of it (at most 60 characters), and `options` are the choices, two or more. The first one is chosen until a visitor changes it.
- A download of that section then has a source for each choice, under `option-` and the `id` of the choice. A choice without a source hides that download.
- Downloads in the section that are the same for everyone still use `any`.

### `rules`: which files stay, and where they go

```text
"rules": { "mode": "keep-except", "patterns": ["README.md", "docs/"], "moves": [{ "from": "boot.dol", "to": "apps/tool/" }] }
```

- `mode` `keep-except` keeps everything except what fits `patterns`. `keep-only` keeps only what fits.
- A pattern is a path inside the archive, from its main folder on. `LICENSE` is that one file, `docs/` is everything in that folder. `*` stands for any characters except `/`, and `<version>` only for a version number such as `1.2`. Upper and lower case do not matter. With `skipOuter`, leave the outer folder out.
- `moves`: the first one that fits is used. `from` is a file or a folder with `/` at the end. A file goes into the folder `to` if that ends with `/`, otherwise `to` is its new path and name. For a folder, everything in it goes to `to`. With `/` in front, `to` starts in the main folder of the zip instead of in `folder`: `/wad/`.
- `folder` of the download is put in front afterwards.
- Do not write rules for files you have not seen. It is better to have none than wrong ones.

### `presets`

| Field | Default | What it is |
| --- | --- | --- |
| `id`, `name` | needed | As for downloads. Give each console its own ids, for example `standard-3ds`. |
| `items` | `[]` | The `id` of each download it ticks. |
| `description` | none | One line, at most 300 characters. |
| `zipName` | from the console | Its own name for the zip. |
| `folder` | none | A folder around everything in the zip. Usually none, because the console would not find the files. |
| `rules` | keep all | Like above, but for the paths in the finished zip. |

One preset with everything that most people need is enough for most consoles.

### `help`: the tutorial

Leave it out if you only want the built-in texts. All texts are at most 1000 characters, without HTML.

| Field | What it is |
| --- | --- |
| `guideName`, `guideUrl` | Name and address of the guide that visitors follow afterwards. The most useful part, so look for a good one. |
| `about`, `model`, `presets`, `downloads`, `system`, `zip`, `card`, `extract`, `end` | Own texts for the steps: what the page is, the models, the presets, the list, the kind of PC, the zip, writing to the SD card, extracting the zip, and what comes after it. |
| `backup` | Own text about making a backup. Only shown before files are written to an SD card that is not empty. |
| `titles` | Own titles for the same steps, at most 100 characters each: `{ "end": "Follow the guide" }`. |
| `hidden` | Steps that are not shown: `["model"]`. |
| `chapters` | Only if the guide is a video on YouTube: `[{ "time": "2:05", "name": "What you need" }]`. |
| `next` | "What now?", the steps that visitors see when their zip is ready. Leave it out for the built-in steps. |

`next` has a `title` and `steps`, in the order in which they are shown:

```
"next": { "title": "What now?", "steps": [{ "kind": "extract" }, { "kind": "own", "when": "zip", "title": "Put the SD card into your Wii", "text": "It is behind the small door at the front. Pictures: https://example.org/sd" }] }
```

| Field of a step | What it is |
| --- | --- |
| `kind` | `extract` (extracting the zip), `extractPc` (the same, if there are only programs for the PC), `programs` (programs for the PC that are in the zip too), `eject` (taking the SD card out, if something is for the console), `guide` (the link to the guide), or `own` for a step of your own. Built-in steps that are missing are added at the end. |
| `when` | Only for your own steps: `any`, `zip` (after "Download ZIP") or `card` (after "Write to SD card"). |
| `show` | `false` hides the step. |
| `title`, `text` | At most 100 and 1000 characters. Without them, a built-in step keeps its own. `{zip}`, `{folder}` and `{folders}` become the name of the zip, its first folder, and the folders with programs for the PC. Addresses that start with `https://` can be clicked. |

### Complete example

```json
{
	"aio": 2,
	"consoles": [
		{
			"slug": "my-wii",
			"data": {
				"name": "My Wii",
				"description": "For a normal Wii. Not for a Wii U.",
				"zipName": "My-Wii-AIO",
				"help": {
					"guideName": "Wii Hacks Guide",
					"guideUrl": "https://wii.hacks.guide/"
				},
				"sections": [
					{ "id": "essentials", "name": "Essentials" },
					{ "id": "pc-tools", "name": "PC tools" }
				],
				"presets": [
					{ "id": "standard-my-wii", "name": "Standard setup", "description": "What most people need", "items": ["nintendont"] }
				],
				"items": [
					{
						"id": "nintendont",
						"name": "Nintendont",
						"description": "Plays your GameCube games from an SD card or USB drive",
						"section": "essentials",
						"sources": { "any": { "type": "osc", "slug": "Nintendont" } }
					},
					{
						"id": "tiny-wii-backup-manager",
						"name": "Tiny Wii Backup Manager",
						"description": "Copies Wii and GameCube games to a USB drive or SD card",
						"section": "pc-tools",
						"folder": "PC Tools/Tiny Wii Backup Manager",
						"sources": {
							"windows": { "type": "github", "repo": "mq1/TinyWiiBackupManager", "asset": "TinyWiiBackupManager-v*-windows-x64.exe", "unpack": false },
							"mac": { "type": "github", "repo": "mq1/TinyWiiBackupManager", "asset": "TinyWiiBackupManager-v*-macos-universal.dmg", "unpack": false }
						}
					}
				]
			}
		},
		{
			"slug": "my-wii-u",
			"data": {
				"name": "My Wii U",
				"zipName": "My-Wii-U-AIO",
				"sections": [
					{ "id": "essentials", "name": "Essentials" },
					{ "id": "pc-tools", "name": "PC tools" }
				],
				"items": [
					{
						"id": "hb-app-store",
						"name": "HB App Store",
						"description": "Finds and installs more homebrew on the Wii U itself",
						"section": "essentials",
						"sources": { "any": { "type": "hbas", "store": "wiiu", "slug": "appstore" } },
						"rules": { "mode": "keep-except", "patterns": ["info.json", "manifest.install"] }
					},
					{
						"id": "guiformat",
						"name": "guiformat",
						"description": "Formats large SD cards and USB drives as FAT32",
						"section": "pc-tools",
						"folder": "PC Tools/guiformat",
						"sources": { "windows": { "type": "url", "url": "https://ridgecrop.co.uk/guiformat.exe", "proxy": true, "unpack": false } }
					}
				]
			}
		}
	]
}
```

### Check before you answer

1. Is it valid JSON, with `"aio": 2`?
2. Is every `section`, every `id` in a preset and every `id` in `models` there under exactly that name? Is every `card` the `id` of another download in the same section?
3. Is every `id` and every `slug` used only once in its list?
4. Does each download have either `any`, or systems, or choices of its section's dropdown, never two of these?
5. Did you really look up every address, slug, repository and file name? Tell the person which ones you could not check.
6. Do the files end up where the console looks for them?
