# AIO Downloader

A WordPress plugin. Visitors tick the apps and tools they want and get one zip that they extract to their SD card. Everything on that page is managed in a panel inside WordPress. Lists for the Wii, Wii U and vWii are included.

- Every download is looked up when the visitor asks for it, so nobody has to enter new versions by hand.
- The visitor's browser gets the files, unpacks them and builds the zip. Files from hosts that do not allow downloads from other websites go through the site, so no separate CORS proxy is needed.
- Visitors always get the newest version. Files that went through the site or are kept in the visitor's browser are used again only if there is no newer one. See [Stored files](#stored-files).
- The site's own traffic stays small: most files come straight from their host. See [Traffic](#traffic).
- There is nothing to compile. The plugin is plain PHP, JavaScript and CSS.

**Contents**

1. [Test site on your own PC](#1-test-site-on-your-own-pc)
2. [Setting it up in WordPress](#2-setting-it-up-in-wordpress)
3. [Moving the lists and updating the plugin](#3-moving-the-lists-and-updating-the-plugin)
4. [Adding a download](#4-adding-a-download)
5. [When something goes wrong](#5-when-something-goes-wrong)

## 1. Test site on your own PC

This starts a complete WordPress with the plugin, reachable only from your own PC. Changes to the files in this project show up after refreshing the page.

### Fedora

1. Install what is needed:

   ```bash
   sudo dnf install git podman podman-compose
   ```

2. Download this project:

   ```bash
   git clone https://github.com/Caver1K/Remake-AIO-Downloader.git
   ```

3. Start the site. The first time takes a few minutes.

   ```bash
   cd Remake-AIO-Downloader && dev/setup.sh
   ```

At the end it shows the address of the page, the address of the panel, and the user name and password. Run the same command again to start the site after a restart of the PC, or to see the password again.

| Command | What it does |
|---|---|
| `dev/setup.sh` | Starts the site |
| `dev/setup.sh stop` | Stops it and keeps everything |
| `dev/setup.sh reset` | Deletes the local site, after asking |
| `dev/setup.sh zip` | Makes the plugin zip for WordPress |

### Windows

You need:

- 64-bit Windows 11, version 23H2 or newer, or 64-bit Windows 10, version 22H2. To see yours, press **Windows key + R**, type `winver` and click **OK**.
- 8 GB of memory.
- Virtualization, switched on in the BIOS/UEFI of the PC. The **Performance** tab of the Task Manager shows whether it is on. If it is off, Microsoft [explains how to change that](https://support.microsoft.com/en-us/windows/experience/enable-virtualization-on-windows).
- WSL 2, version 2.1.5 or newer. This is the part of Windows that runs Linux programs, and Docker Desktop uses it. Steps 1 and 2 install and check it.

1. Install WSL 2. If you already have it, go on with step 2. Right-click PowerShell in the Start menu, choose **Run as administrator**, and run this. Then restart the PC.

   ```powershell
   wsl --install --no-distribution
   ```

2. Open PowerShell as administrator again and update WSL. If Windows asks for another restart, do it.

   ```powershell
   wsl --update
   ```

   Then check it. This has to show a WSL version of 2.1.5 or newer:

   ```powershell
   wsl --version
   ```

   If it shows no version, your WSL is too old for Docker Desktop. Docker [describes how to update it](https://docs.docker.com/desktop/setup/install/windows-install/#wsl-verification-and-setup).

3. Install Docker Desktop and Git. Open PowerShell normally, not as administrator, and run these one by one, then restart the PC:

   ```powershell
   winget install Docker.DockerDesktop
   ```

   ```powershell
   winget install Git.Git
   ```

4. Start Docker Desktop, accept the terms and wait until it says that it is running.
5. Download this project. Open PowerShell, again not as administrator, and run:

   ```powershell
   git clone https://github.com/Caver1K/Remake-AIO-Downloader.git
   ```

6. Open the folder `Remake-AIO-Downloader`, then `dev`, and double-click `setup.bat`. The first time takes a few minutes.

At the end it shows the addresses, the user name and the password. Docker Desktop has to be running every time you use `dev\setup.bat`, except for `dev\setup.bat zip`.

Podman Desktop works as well, if you prefer it. It needs Compose too: in Podman Desktop, open **Settings > Resources** and click **Setup** in the **Compose** tile.

The other commands, from PowerShell in the project folder: `dev\setup.bat stop`, `dev\setup.bat reset` and `dev\setup.bat zip`.

### Other OS

First install what is needed, as described for your system below. After that, everything is the same as under [Fedora](#fedora): follow steps 2 and 3 there and use the commands from the table.

#### macOS

1. Download [Docker Desktop](https://docs.docker.com/desktop/setup/install/mac-install/). Take the version for *Apple silicon* or for *Intel chip*. **Apple menu > About This Mac** shows which one your Mac has. Docker Desktop needs one of the three newest macOS versions.
2. Open `Docker.dmg`, drag Docker to the Applications folder and start it. Accept the terms and wait until it says that it is running.
3. Open a new Terminal window and install Git with this command. Click **Install** in the window that opens. If Git is already there, the command says so.

   ```bash
   xcode-select --install
   ```

Docker Desktop has to be running every time you use `dev/setup.sh`, except for `dev/setup.sh zip`.

#### Ubuntu, Linux Mint and Debian

1. Update the package list:

   ```bash
   sudo apt update
   ```

2. Install Git and Docker. On Ubuntu 22.04 or newer and Linux Mint 21 or newer:

   ```bash
   sudo apt install git docker.io docker-compose-v2
   ```

   On Debian 13 or newer:

   ```bash
   sudo apt install git docker.io docker-cli docker-compose
   ```

3. Allow your user to use Docker, then restart the PC:

   ```bash
   sudo usermod -aG docker $USER
   ```

Step 3 gives your user, and every program you start, the same power over the PC as the administrator (root). Docker [explains this here](https://docs.docker.com/engine/install/linux-postinstall/). Do it only on a PC where that is fine for you.

On Debian 12, the package `docker-compose` is too old. Install Docker as [Docker describes it for Debian](https://docs.docker.com/engine/install/debian/) instead, and Git with `sudo apt install git`. Then do step 3.

#### Arch Linux

1. Install Git and Docker. This also updates the system, as Arch recommends.

   ```bash
   sudo pacman -Syu git docker docker-compose
   ```

2. Let Docker start together with the PC:

   ```bash
   sudo systemctl enable docker.service
   ```

3. Allow your user to use Docker, then restart the PC. This gives your user the same power over the PC as the administrator (root).

   ```bash
   sudo usermod -aG docker $USER
   ```

#### Any other Linux

Install Git and one of these two. The commands are then the same as on Fedora.

- **Podman** and **podman-compose** 1.1 or newer. Your user needs no extra rights for this.
- **Docker** with Docker Compose version 2 or newer. It is the right one if `docker compose version` shows a version. The older `docker-compose`, written with a hyphen, is not enough. Docker has to be running, and your user must be allowed to use it, as in step 3 for Arch Linux.

If both are there, `dev/setup.sh` uses Podman. It uses Docker if podman-compose is missing or too old, like the one of Ubuntu 24.04, Linux Mint 22 and Debian 12. If something is missing or not running, it says what to do.

### Look

The local site looks like funkyscott47.com, with a galaxy behind dark glass. That comes from **Appearance > Customize > Additional CSS**, where you can change it. (If the Astra theme could not be downloaded, that menu entry is missing; open <http://localhost:8080/wp-admin/customize.php> instead.) What you change there stays. If you change nothing or empty it, the next start puts the newest version there. For a light site, write only `/* light */` there.

### Using another port

The site uses port 8080. If another program already uses it, change `AIO_PORT` in the file `dev/.env` and start the site again. The first start makes that file. On Linux and macOS, file managers hide it because of the dot in front.

## 2. Setting it up in WordPress

### What you need

- A WordPress login that may install plugins (an administrator).
- WordPress 6.7 or newer and PHP 8.1 or newer. WordPress shows both under **Tools > Site Health > Info**.
- The PHP extension cURL. Nearly every server has it, and the plugin says so if it is missing.
- A server that may connect to other websites. Nearly every server can.
- About 2 GB of free disk space for [stored files](#stored-files). The limit can be changed in the settings.

### Step 1: get the plugin zip

Open [Releases](https://github.com/Caver1K/Remake-AIO-Downloader/releases) and download `aio-downloader-....zip` from the newest one.

You can also make it yourself: run `dev\setup.bat zip` on Windows or `dev/setup.sh zip` on any other system. The zip is then in the folder `dist`, for example `dist/aio-downloader-1.1.2.zip`.

Do not use the zip from GitHub's green **Code** button or a release's **Source code**. It holds the whole project, and WordPress cannot install that.

### Step 2: install it

1. Log in to WordPress and go to **Plugins > Add Plugin**.
2. Click **Upload Plugin** at the top, choose the zip and click **Install Now**.
3. Click **Activate Plugin**.

The menu on the left now has **AIO Downloader**. It opens the panel, with the tabs **Consoles**, **Users** and **Settings** at the top. Where it says **AIO Downloader > Settings** below, click the menu entry and then the tab. The Wii list is already in it and published, but visitors cannot see it until it is on a page.

### Step 3: put it on a page

1. Go to **Pages > Add Page**. If WordPress offers patterns, close that window.
2. Give the page a title, for example *Downloads*.
3. Click **+**, search for **Shortcode**, choose it, and type this in the block:

   ```
   [aio_downloader]
   ```

4. Click **Publish**, and **Publish** once more.
5. To return from the editor to the normal menu, click the arrow at the top left of the editor. Some versions of WordPress have a logo there instead.

Do not put the page in your menu or link to it yet, so visitors do not find it before you have tested it. Do not set it to *Private*: then it cannot be chosen in the next step, and your editors cannot open the test page.

#### A page for one console

You can skip this at first and go on with [step 4](#step-4-the-settings). `[aio_downloader]` first asks which console the visitor has. To put one console right into another page, for example below its modding guide, name it in the shortcode:

```
[aio_downloader console="wii"]
```

- It goes straight to that console, without the question and without the link **Other console**. Presets, **I'm lost** and everything else work as on the main page.
- The name is the address name of the console. You see it in the address of the panel when the console is open: `#console/wii`. The premade lists are `wii`, `wii-u` and `vwii`.
- If the console does not exist, is not published or is hidden, visitors read "These downloads are not available at the moment."
- To open the page with a preset ticked, add `?preset=` and the end of the link that **Copy link** gives you, for example `?preset=standard`.
- Keep the main page with `[aio_downloader]` as well, and choose that one under **Download page** in the settings. The test page and the links of the presets use it.

To link to a console from a button instead, add `?aio=` and its address name to the address of the main page, for example `https://your-site.com/downloads/?aio=wii`. In the editor, click **+**, choose **Buttons**, and put that address into the link of the button. There, visitors can still change to another console.

### Step 4: the settings

1. Go to **AIO Downloader > Settings**.
2. Under **Download page**, choose the page from step 3. The test page and the preset links need it.
3. Fill in a **GitHub token**. Without one, GitHub allows only 60 lookups an hour for all visitors together. When they are used up, GitHub downloads can fail. One token is normally enough: it allows 5,000, and lookups that find nothing new do not count. To make a token:
   1. Log in to GitHub and open <https://github.com/settings/personal-access-tokens/new>.
   2. Give it a name and choose how long it works. Write down when it ends, because it has to be replaced then.
   3. Under **Repository access**, choose **Public repositories**. Add no permissions.
   4. Click **Generate token** and copy it. GitHub shows it only once.
   5. Paste it under **GitHub token**. It stays on the server, and the settings only show its last 4 characters.

   The **+** next to it adds more tokens, up to 10. The next one is only used while the one before is used up or has ended. Two things to know: tokens of the same GitHub account share one limit, so a second one from there only helps when the first ends. And GitHub's terms do not allow sharing tokens to get around the limit.
4. Set **Files sent at once** to a number that fits your server, see [below](#how-many-files-at-once). The default of 2 is safe on almost every server, but visitors have to wait more often than with a higher number.
5. Leave the other settings as they are, and click **Save settings**.

**Seconds between two zips of one visitor** is 60. Whoever is faster sees "You are rate limited" and when to try again. `0` switches it off. The time starts with the first file that goes through this site, so a zip that needs none, or was stopped before, does not count. Visitors are told apart by their internet address, so people who share a connection share the limit. Two things to know:

- If the site is behind Cloudflare or another service like it, the web server has to be set up to see the visitor's real address. Otherwise all visitors count as one: together they get one zip a minute, and only 3 files at the same moment. To check it, make a zip with a PC tool (in the Wii list, all of them go through this site) in a private browser window on your PC, and directly afterwards one on a phone without Wi-Fi. If the second is refused, set up the real address (nginx: `real_ip_header`), or use `0`.
- The limit protects the traffic of the downloads. It cannot stop an attack that floods the website itself. That needs a limit in front of WordPress, for example in nginx or Cloudflare.

#### How many files at once

**Files sent at once** limits how many files the site passes on at the same moment, for all visitors together. The default is 2, the most is 50. If all places are taken, the browsers of further visitors wait and try again. One visitor never gets more than 3 places. Files that come straight from their host need none.

WordPress runs on PHP, and a server runs only a limited number of PHP processes. Every page needs one for a moment, but a file can keep one busy until it is finished. If files take all of them, **the whole website stops answering**. So the setting has to be clearly lower than the number of processes. That can be a small number: PHP-FPM allows only 5 processes at first on Debian, on Ubuntu and in the official Docker images.

1. In WordPress, open **Tools > Site Health > Info > Server**. **PHP SAPI** says how your server runs PHP.
2. Find out how many processes there can be:
   - **`fpm-fcgi`** is PHP-FPM. Run this on the server. The number is behind `pm.max_children`. If there are several lines, take the one for your site.

     ```bash
     grep -r "^pm.max_children" /etc/php*
     ```

     In the official Docker images, the files are in `/usr/local/etc/php-fpm.d` instead.
   - **`apache2handler`** is Apache with PHP built in. On Debian and Ubuntu, run this. The number is behind `MaxRequestWorkers`, normally 150.

     ```bash
     grep "MaxRequestWorkers" /etc/apache2/mods-enabled/mpm_prefork.conf
     ```

   - **With a hosting panel**, look at the PHP settings of your domain. Plesk has `pm.max_children` there, and cPanel calls it **Max Children**. If you cannot find it, ask your host: "How many PHP processes can my website run at the same time?"
3. Set **Files sent at once** to about half of that number, for example 2 for 5 processes, 10 for 20, and 50 for 100 or more. If you cannot find the number out, leave it at 2.

With only 5 processes, it is better to allow more, for example 20. On Debian and Ubuntu, change the number in the file that the first command showed (as administrator, with `sudo`). Then restart PHP, with the version from the path of that file:

```bash
sudo service php8.4-fpm restart
```

Each process can take 50 to 100 MB of memory, so 20 of them can need 2 GB. `free -h` shows under *available* how much there is. If other programs run on the same server, leave enough memory for them, and choose a lower number if they become slow while people download.

How to notice that the setting does not fit:

- **Too high:** the whole website becomes slow or stops answering while people download. Use a smaller number, or allow more processes. When all processes were busy, the log of the server says so. Apache with PHP built in writes `server reached MaxRequestWorkers setting` into `/var/log/apache2/error.log`. PHP-FPM writes `server reached pm.max_children setting`, and this command looks for it:

  ```bash
  sudo grep -r "max_children" /var/log/php*
  ```

- **Too low:** visitors often read "waiting for a free place" for a long time, although the website is fast. Use a larger number, but stay at about half of the processes. The same text is there while the site gets a new file from its host, so seeing it now and then is normal.

With nginx, slow visitors are less of a problem: in its normal setup it takes the file from PHP right away and sends it on by itself. But a file that the site first has to get from its host still keeps a process busy, so the setting matters there too.

### Step 5: the users

People who manage the lists do not need a normal WordPress account.

1. Go to **AIO Downloader > Users** and click **Add user**.
2. Choose a username, a password of at least 10 characters and a role:
   - **Editor** can edit, test and publish the consoles that you tick.
   - **AIO admin** can do everything in the panel, users and settings included.
3. Give them the address of the panel: your site's address followed by `/wp-admin/admin.php?page=aio-downloader`.

These accounts only see the panel. The rest of WordPress stays closed to them. **Lost your password?** on the login page does not work for them. If someone forgets the password, click **Edit** next to the user and enter a new one. WordPress administrators always have full access and are not in this list.

### Step 6: test, then publish

1. Go to **AIO Downloader > Consoles** and click **Wii**.
2. Click **Check all links**. It asks for the start of every file and shows which downloads work.
3. Click **Open test page**. It shows your draft as visitors would see it. Only people with access to that console can open it.
4. Tick a few downloads, click **Download ZIP** and look inside the zip.
5. If you changed something, a line below the name of the console says that it is only saved as a draft. Click **Publish** there, or next to **Save as draft** in the panel where you change something. Until then, visitors keep the previous version. **History** can bring an older version back. Visitors then see that one right away.
6. Open the page in a private browser window and make one real download.
7. Put the page in your menu.

## 3. Moving the lists and updating the plugin

### From the local site to the real one

1. On the local site, go to **AIO Downloader > Consoles** and click **Export**. Everything is ticked already, so click **Export** once more. You get one file.
2. On the real site, go to **AIO Downloader > Consoles**, click **Import** and choose that file.
3. For each console that is there already, choose **Replace** under **Where to**. Then click **Import**.
4. Check the drafts on the test page and publish each console.

Users and everything under **Settings**, such as the GitHub token, are not in the file, so set those up on the real site.

### Export and import only some things

**Export** and **Import** are on the page with all consoles and inside each console. In both, every download, preset and setting has its own tick, and so has the tutorial. A tick above a group is for the whole group.

When importing, you choose under **Where to** what happens to each console of the file:

| Choice | What happens |
| --- | --- |
| **A new console** | It is made with what is ticked. Only AIO admins can do this. |
| **Add to ...** | Only what is ticked is added or replaced. Everything else in that console stays. |
| **Replace ...** | The downloads and presets of that console are thrown away first. It first says what gets lost, and asks. |

Each line says if something is new, replaces yours or is the same as yours. A section or model that a download needs comes along by itself. An import only changes drafts, so visitors see nothing of it until you publish. Files of older versions of the plugin work too.

### Making consoles with an AI

An import file is plain text, so an AI can write one with as many consoles as you want. [docs/making-import-files.md](docs/making-import-files.md) explains the format and has a text that you can give to the AI. Check the links and the test page before you publish.

### Premade lists for Wii, Wii U and vWii

They are in the plugin, but only the Wii is there from the start. Click **Import** and then **Wii U** or **vWii**. You can leave things out, or add single downloads to another console. Then click **Import** at the bottom. Check the new draft on the test page, then publish it.

The vWii is the Wii mode of the Wii U. It has its own list because it needs other files: **never put WAD files of the Wii on a vWii or the other way round**, because the wrong IOS (a part of the console's system) can break it.

### Updating the plugin

WordPress looks for a new version twice a day and shows it under **Plugins**, like for every other plugin. Click **Update now** there, or open **AIO Downloader > Settings**: at the bottom you see your version and the button to update. **Look for updates** asks right away. With **Enable auto-updates** under **Plugins**, WordPress updates it by itself. Only a WordPress administrator can update the plugin, not an AIO admin.

All consoles, users, settings and fonts stay. The lists you already have are not changed. They also stay when you delete the plugin, unless **Delete everything when the plugin is deleted** is ticked in the settings.

- WordPress gets the new version from the releases of this repository. It asks GitHub without your token, and uses that only if GitHub allows no more lookups without one.
- The local site is never updated this way, because it uses the files of the repository. Get the newest files there with `git pull`.

### Making a new version

1. Raise the version in `aio-downloader/aio-downloader.php`. It stands there twice: behind `Version:` and in `AIO_VERSION`.
2. Write what is new into `CHANGELOG.md`, under a line with the version, for example `## 1.0.1`. The release and **View details** in WordPress show it.
3. Commit both. As soon as they are on `main`, GitHub makes a new release with the zip by itself.

## 4. Adding a download

If you only take care of the lists, start here. Open the address of the panel that you were given, log in and click your console. [Step 6](#step-6-test-then-publish) shows how to test and publish.

Downloads are shown in **sections**, for example *Essentials* and *PC tools*. A new console starts with one, *Downloads*. **Add section** adds more. Drag a section by the dots next to its name, or use its arrows, to move it with all its downloads. Under **Edit console** you can rename them. There you also add **models**, if there is more than one kind of this console. With two or more, visitors choose theirs, and each download says under **Works on** where it fits.

Open a console and click **Add download**, or click **Edit** next to an existing one. **Add from homebrew store** is faster: it has the Open Shop Channel (Wii, vWii) and the Homebrew App Store (Wii U, Switch). **Duplicate**, inside **Edit**, copies a download. AIO admins make other consoles with **Add console**, or with **Import** from a premade list or a file.

Choose under **Where it comes from**:

| Source | What to fill in | Example |
|---|---|---|
| Open Shop Channel (Wii, vWii) | Click **Choose app** and pick it from the list | `Nintendont` |
| Homebrew App Store (Wii U, Switch) | Click **Choose app** and pick it from the list of <https://hb-app.store> | `nxdumptool` |
| GitHub, newest release | **Repository**, then click **Choose file** | `mq1/TinyWiiBackupManager` and `TinyWiiBackupManager-v*-windows-x64.exe` |
| Google Drive | The normal share link of one file. Its access must be *Anyone with the link* | `https://drive.google.com/file/d/.../view` |
| Direct link | The address of the file | `https://ridgecrop.co.uk/guiformat.exe` |

- The `*` in a GitHub file name stands for the part that changes with each version. **Choose file** fills it in for you.
- To update a file on Google Drive, upload a new version of the same file there. The link stays the same.
- Every link is tested by itself as soon as it is complete. **Test download** does it again. If the host of a direct link does not allow downloads from other websites, the test fails and offers **Switch the CORS proxy on**. The file then goes through your site, which costs traffic.
- A link to a file of a GitHub release (`.../releases/download/v1.2/...`) always stays at that version. The panel says so and offers **Always use the newest release**.
- A PC tool can have a different file for Windows, Linux and Mac. Set **Which file** to *Different files for Windows, Linux and Mac*.
- The same works with a dropdown of your own, see below.
- **Show on one card with** puts a download on the card of another one in its section, for example an app as `.3dsx` and as `.cia`. Visitors see them next to each other with one tick, and get all of them. Each stays a download of its own in your list, with its own name, icon, source and folder. More than two are possible. To take one off again, choose *A card of its own* or drag it away from the others.
- **Writes to system memory** shows a label on the page. Tick it for apps that change the console itself, not only the SD card.
- **Warning label** shows a short text of your own in the same way, for example *Only for normal Wii*.
- **Include pre-releases** also takes test versions from GitHub, if they are newer.
- **Ask for a fresh copy** is only needed if visitors still get an old version after a direct link got a new file.
- If the test of a link fails, the panel asks before it saves it. A failed link does not stop the other downloads: visitors can leave it out.

**What goes in the zip, and where**

1. Tick **Unpack archives** for ZIP, 7z, RAR and tar.gz files. Off puts the archive itself in the zip.
2. Click **Choose files and folders**. This fetches the newest version and opens a window like a file explorer. On the left is the download: tick what you want. On the right is the zip, as it will be on the SD card.
3. Drag files and folders on the right to where they should be, or straight from the left. **New folder**, **Rename**, **Move to...** (for phones and the keyboard), **Remove folder, keep contents** and **Leave out** do the rest, and **Undo** takes back one step after the other. Hold Ctrl or Shift to select several. Pale folders are used by your other downloads and are only added if you put something into them. If the folders for the SD card are inside others, **Put apps in the main folder** moves them out with one click.
4. Click **Use this**.

Example: a zip holds the folder `Custom IOS` with four WAD files that have to be in `wad`. Drag `Custom IOS` to `wad`, click it, and click **Remove folder, keep contents**.

You only do this once. Every zip gets the newest version, and its files go to the same places, also if a version number in their names changes. **Files that a later version adds** decides about new files. If the newest version of an app is packed in another way one day, visitors still get it, with a warning that some files may be in the wrong place. The list of downloads then says **packed differently**: open this window again and choose once more.

The window fills in **Folder in the zip**, **File name** and **File rules by hand**. You can also write there yourself. In a rule, `*` stands for anything, and `<version>` only for a version number. Rules that you wrote yourself stay when you use the window later.

Then click **Save as draft**, or **Publish** to show it to visitors right away. **Publish** first lists everything that is not published yet, and asks. After **Save as draft**, look at the test page, use **Check file conflicts** to see whether two downloads write the same file or a rule no longer matches anything, and click **Publish**. **Discard changes** throws away everything that is not published yet.

### A dropdown for a section

Every section can have its own dropdown right above it, like **Your PC** above the PC tools. Visitors choose something there, for example their region, and each download gives them the file for it. No section has one at first.

1. Click **Edit section** next to the name of the section and tick **Enabled** under **Dropdown**.
2. Fill in the text in front of it and add at least two choices. The first one is chosen until a visitor changes it. Click **Save as draft**.
3. Edit a download of that section, set **Which file** to *Different files per choice*, and fill in a file for each choice. Without a file for a choice, the download is hidden for it.

The dropdown appears as soon as one download has files per choice. If you switch it off, its choices and files are kept, but visitors do not see those downloads until it is on again. A choice that a download still uses cannot be removed.

### Dead links

A download whose link did not work the last time is marked in the list: **✗ Dead link**, with the reason and the time. The list of consoles shows how many there are. The links of all downloads that are switched on are tried by themselves once a day, which gets only the first 2 KB of each file. What fails is tried a second time 10 minutes later and only then marked. If nothing at all can be reached, your server has a problem, so nothing is marked. Links are also tried when you edit a download or click **Check all links**, and when a visitor gets a file through this site. WordPress starts the daily check when someone visits the site. The console shows when it was finished the last time. The mark goes away once the link works or is changed. Visitors do not see it.

### Stored files

Files that go through the site (GitHub, Google Drive, and direct links and homebrew stores with **Send it through this site (CORS proxy)**) are stored on it and used for all visitors.

- Every file is checked before it is stored, so a web page or half an archive is not kept.
- For every zip, the site makes sure that its copy is still the newest one. It asks the host at most every 5 minutes and fetches the file only if it changed. GitHub's answer about the newest release is also used for up to 5 minutes, so a new version can take up to 10 minutes to arrive.
- A few hosts cannot say whether a file changed. The site then fetches the whole file again, also at most every 5 minutes and only when someone makes a zip with it. In the premade lists, that is true for four small Wii U files, together 1.2 MB. Google Drive is not one of these hosts.
- If the host cannot be reached, the stored copy is used if it was checked less than 8 hours ago. The page then shows a warning, and the log says when that was. If a newer version is known but cannot be fetched, the download fails, and the old one is not used.
- To update at once, open the console, click **Update cache**, and then **Update** next to one download or **Update all**. **Choose files and folders** updates its file as well. Both always fetch the whole file and ask GitHub again.
- All other files, such as those from the Open Shop Channel and the Homebrew App Store, come directly from their host. They are never stored on the site.
- The visitor's browser keeps what it downloaded, so a second zip only downloads what is new. It checks every file first and uses it again only if the host still has the same one. Visitors can delete these files at the bottom of the page. The browser keeps at most 1 GB in total and 200 MB per file, for 30 days. The oldest files go first. This only works on an `https` address and on the local site.
- The files are in `wp-content/uploads/aio-downloader-cache`. Files that nobody downloaded for 30 days are deleted, and files that no console uses after one day.
- **Largest total of stored files in MB** in the settings limits their size. If there is more, the oldest are deleted. The plugin also always leaves 200 MB of the disk free. **Empty cache** in the settings deletes all of them.

### What visitors see

- **The look of funkyscott47.com.** Dark glass in front of a galaxy. If the site has these colors itself (`--g-text`, `--g-muted`, `--g-accent`, `--g-border` and `--g-glass` in its CSS), they are used and the background of the site shines through.
- **DM Sans as the font**, or [another one](#the-font). It comes from your site.
- **Your sections, in your order.** The page shows the sections and downloads exactly as they are in the panel, wherever a file comes from. The button of the homebrew store is above them, and apps a visitor adds with it are right below the button in *Added by you*.
- **Browse a homebrew store.** Visitors can look through everything a homebrew store has for their console and add apps to their zip. The list and the apps come straight from the store, so they cost no traffic on your server. Without a change, that is the Open Shop Channel, and the button **Browse Open Shop Channel** is there if your list has at least one app from it. Under **Edit console > Homebrew store API** you can switch it off, change its text, and enter the address of another store (API). It needs the same format as <https://hbb1.oscwii.org/api/v4/contents>. If its server refuses downloads for other websites, tick **Send it through this site (CORS proxy)**. The panel tells you so when you save. Its list and the chosen apps then use the traffic of your server, with the same stored copies and limits as other files that go through it.
- **Size of the zip.** For files that go through your server, the page shows the size of the stored copy. If there is none, it shows the size the last link check found. After an update of the plugin, the daily check starts within a few minutes.
- **After a zip**, the page shows that it is ready and *What now?*. Both disappear as soon as the visitor changes something.
- **Undo** appears below **Clear** and brings back what it took away, until something else is changed.
- **Made by AI.** The last line of the page says so and links to this repository. The words can be changed under **Settings > Texts on the page**.
- **Reloading loses nothing.** Ticks, added apps, preset, PC, model, the log and the instructions stay in the browser tab until it is closed. If the page is reloaded while a zip is being made, a click on **Download ZIP** goes on with it.

### The description of a console

Under **Edit console**, each console can have one short **Description**. Visitors see it below the name where they choose their console, and at the top of its page. The premade lists have one. Consoles that you already have start without one.

### Presets

A preset ticks several downloads at once. Presets are at the side of the page, on phones above the list. Visitors can still change every tick. The preset is only highlighted while the ticks are exactly its own, but its zip settings stay until another preset or **Clear** is clicked.

In the panel you choose their order, the downloads in each, and the final zip: its name, a folder around everything, and with **Choose files and folders** what stays, what is left out and what goes to another folder. **Duplicate** copies a preset. **Copy link** gives a link that opens the page with that preset ticked.

### The "I'm lost" tutorial

Visitors open it with the button above the download bar. Click **Edit tutorial** in a console to change the title and text of every step, and untick **Show this step** to leave one out. An empty field uses the built-in text.

The last step is the guide. For the Wii, that is the video guide by FunkyScott47. If the link is a video on YouTube, you can add its **timestamps**, one in each line, for example `2:05 What you need`. You can copy them from below the video. A click on one starts the video there. When there is a newer guide, change the link, its name and the timestamps. The title and text of this step stay as they are, so check that they still fit.

The tutorial where visitors choose their console is in the **Settings**. Further down there are buttons to the tutorial of each console.

### "What now?" and all other texts

- **Edit "What now?"** in a console changes the steps that visitors see when their zip is ready: titles, texts and order. Untick **Show this step** to leave one out, and add your own with **Add a step**. Each step is only shown when it fits, for example *Eject the SD card* only if something is for the console.
- **Settings > Texts on the page** has every other text and button of the page, for all consoles at once. Messages of the server and of the hosts, such as *The host answered with error 404*, cannot be changed.
- Names, descriptions, sections and presets are changed in the console itself. An empty field always means the built-in text.

### The font

**Settings > Font** changes the font of the whole download page and of the panel. Only the log keeps its own, and so does the rest of the WordPress admin.

1. Click **Choose font**. The search finds fonts by their name, **Kind** shows only one sort, and **Preview text** shows your own words in every font.
2. Click a font, then **Save settings**. Your site gets the files of the font at that moment, and a bar shows how far it is. If that fails, visitors keep the font they had.

- **The chosen font and the 5 before it** are at the top of the window.
- **More than 3,000 fonts** come from [Fontsource](https://fontsource.org), which has nearly all of Google Fonts and many others. They are free to use on websites. Fonts whose letters nobody can read, such as barcodes and emojis, are left out.
- **Your own fonts:** click **Import a font** in the same window. WOFF2, WOFF, TTF and OTF work, with a second file for bold if you have one. The license of the font has to allow using it on a website. Your fonts stay on the site until you delete them with the **✕**.
- **Same as the website** loads no font. The page then has that of your theme, and the panel that of WordPress.
- **Privacy:** visitors get the font only from your site, never from Fontsource or Google. Only the previews in the window come from there, straight into the browser of the person who opens it.
- **Traffic:** most fonts are 20 to 60 KB for each visitor, once. The settings show the number for the chosen one. A font with a single weight has no real bold, so browsers thicken it themselves.
- The files are in `wp-content/uploads/aio-downloader-fonts`. DM Sans is in the plugin itself.

### Writing straight to the SD card

Off at first. Switch it on per console under **Edit console > Write straight to the SD card**. Visitors then get a second button next to **Download ZIP**, in browsers that can do it (Chrome, Edge and similar ones on a PC, on an `https` address). It asks before it replaces files.

If the card is not empty, visitors first see a question about a backup. Change its text right below the switch, for each console.

Browsers do not let websites write some kinds of files. In Chrome on Windows these are for example `.ini` and `.cfg`, which Nintendont and Priiloader have. Everything else is written, and those files are saved on the PC as a small zip (`...-rest-....zip`) that visitors extract onto the SD card too. The page tells them so.

### Traffic

**Settings** shows how much went through the server, per month and per download. These files go through it: GitHub releases, Google Drive, and direct links with **Send it through this site (CORS proxy)**. To save traffic, use the Open Shop Channel, the Homebrew App Store, or a direct link whose test says that the CORS proxy is not needed. Files on `raw.githubusercontent.com` are such links, files of GitHub releases are not.

## 5. When something goes wrong

1. **On the page:** open **Show log** under the download button. It lists every address, the answer of the host, the size and the reason of a failure. **Copy log** copies it, so visitors can send it to you.
2. **In the panel:** click **Check all links** to see which downloads fail at the moment.
3. **On the server:** some problems, such as a host that answers this site with an error, are also in the PHP error log, in lines that begin with `AIO Downloader:`. If you do not know where that log is, put these lines in `wp-config.php`, above the line that says to stop editing. If the file already has a line with `WP_DEBUG`, put them in its place, because only the first one counts. The log is then `wp-content/debug.log`. Change it back afterwards and delete that file, because on many servers everyone can open it.

   ```php
   define('WP_DEBUG', true);
   define('WP_DEBUG_LOG', true);
   define('WP_DEBUG_DISPLAY', false);
   ```

| Message | Meaning and what to do |
|---|---|
| The host sent a web page instead of the file | The link is wrong, the Google Drive file is not shared, or it was downloaded too often today. Open the address in a private browser window |
| The host answered with error 404 | The file is gone or has another address. Change the link |
| The website this file comes from is not working right now (error 5..), or is too slow or down | A problem at the host, not of your site. Try again later. If it stays, look for another source |
| GitHub could not be reached | A short problem at GitHub, or your server may not connect to it. Try again later |
| The newest release of ... has no file like ... | The project renamed its files. Click **Choose file** again |
| "..." fits more than one file | Make the file name more exact |
| GitHub refused the request, probably because the hourly limit is reached | Save a GitHub token in the settings, or wait an hour |
| GitHub refused the token | The token has ended. Make a new one, add it in the settings and remove the old one there |
| No files were left after applying the rules | The archive looks different in its newest version. Click **Choose files and folders** and choose again |
| The host could not be reached, or it refuses downloads for other websites | For a direct link: click **Test download** in the panel and switch the CORS proxy on if it says so. If it is only one visitor, an ad blocker or their connection is the reason |
| The downloader was updated. Please reload this page | The page was open while the plugin was updated. Reload it |
| You are rate limited | This visitor, or someone on the same internet connection, just made a zip. See **Seconds between two zips of one visitor** in [step 4](#step-4-the-settings) |
| This site is busy with other downloads | More files are passed on than **Files sent at once** allows, or a large file is still being fetched. The page keeps trying for 8 minutes by itself. If it happens often, see [How many files at once](#how-many-files-at-once) |
| The archive is damaged or incomplete | Click **Update cache** in the console. If it stays, the file at the host is damaged |
| The host sent a text instead of the file | The link is wrong, or the file was downloaded too often today |
| The host has sent nothing for 60 seconds | The host is overloaded or down. Try again later |
| This site's disk is nearly full | Free some space, or click **Empty cache** in the settings |
| The host sent something that is not an archive | The link is wrong, or the file was downloaded too often today. For a file that is not an archive, untick **Unpack archives** |
| The file is larger than the limit of ... MB | Raise **Largest file in MB** in the settings |
| This font could not be fetched | Your server cannot reach `api.fontsource.org` or `cdn.jsdelivr.net` at the moment. The error log of the server says more. Try again later, or download the font yourself and import it |
| This site could not store the file | The server's disk is full, or WordPress may not write in `wp-content/uploads` |
| A new version does not show up | The last check was less than 10 minutes ago. Click **Update cache** in the console |
| The host ... was not found | The server cannot reach that host. Check the address and the server's internet connection |

The page says "The downloads could not be loaded" and shows **Try again**: the reason stands behind it. If it is about the REST API or about permissions, a security plugin probably blocks the addresses under `/wp-json/aio/v1/` for visitors. Allow them there.

The page says "The downloads could not be loaded. Please reload the page or try another browser.": the browser is very old, or a plugin that combines or delays scripts is in the way. Exclude the AIO Downloader in that plugin.

The page looks old or does not load after an update: empty the cache of your caching plugin or your host, if the site has one. For the usual caching plugins, the AIO Downloader does that by itself.

## For developers

| Command | What it tests |
|---|---|
| `php tests/php/run.php` | PHP parts that work without WordPress |
| `npm test` | JavaScript parts that work without a browser, such as unpacking, file rules and making the zip. Needs Node.js 21 or newer |
| `dev/test-wp.sh` | The plugin inside a separate test WordPress |
| `dev/test-e2e.sh` | The page and the panel in a real browser. Needs Playwright. `TEST_BROWSER=/path/to/chrome` takes another Chrome, such as an old one |
| `node --test tests/live/full-run.mjs` | Makes zips with the real files from the internet, on the local site. Needs Playwright. Set **Seconds between two zips of one visitor** to `0` first |

`dev/setup.sh` has to have run once before the last three.

## Credits and license

Made from [AIO-Downloader](https://github.com/Caver1K/AIO-Downloader) by Caver1K and its fork [repo](https://github.com/terese-i-kassan/repo) by terese-i-kassan. Uses [JSZip](https://github.com/Stuk/jszip), [7z-wasm](https://github.com/use-strict/7z-wasm) and the font [DM Sans](https://github.com/googlefonts/dm-fonts). License: [GPLv3](LICENSE).

The apps and tools in the lists belong to their makers. This project only links to them.
