---
title: Lumen, the request-first interface
description: Use bundled Lumen, open full SeerrNG, or run the optional companion frontend.
sidebar_position: 12
---

# Lumen, the request-first interface

Lumen is bundled with SeerrNG. Fresh installs open it after setup. Existing
installations retain full SeerrNG at their normal address; administrators can
choose another default in **Settings → General**. Included Lumen is available at
`/lumen/` and full SeerrNG at `/seerrng`, including before sign-in. A separately
configured companion remains optional and keeps its own presentation settings.

Lumen is a distinct, simpler front end for SeerrNG. It has the screens your users
actually use: Discover, Movies, Series, Books, Audiobooks, Search, Requests and
their profile. It works well on phones, and **Watch on Plex** offers a link to the
Plex app on supported phones and tablets. App handoff depends on the installed
Plex app and device settings; a browser link is also available.

Included Lumen uses SeerrNG's API and session on the same address.

- **Your users** sign in with their existing Plex, Jellyfin, Emby, or local account.
  Requests, permissions and request limits stay with SeerrNG.
- **Administrators** have an **Administration** section in the desktop sidebar.
  On phones and tablets, open **You** in the bottom navigation; Administration
  appears immediately below your profile. **Lumen Settings** controls presentation
  and branding. **SeerrNG Administration** opens the complete interface for service
  configuration, users, notifications, logs and other administrative tools, using
  your existing signed-in session. Short desktop sidebars scroll to keep links
  reachable. These administrative links require the administrator permission;
  regular accounts retain the existing **Full SeerrNG** link under **You → More**.
- **Included Lumen** saves presentation settings under the existing SeerrNG config
  volume. An optional companion uses its own `/lumen-data` volume. Companion
  settings are not automatically imported into the included copy.

The usual deployment needs one container:

```text
 browser / phone ──► SeerrNG (port 5055: Lumen and full interface) ──► media services
```

An independently configured companion remains optional:

```text
 browser / phone ──► Lumen companion (port 5080) ──► SeerrNG (port 5055)
```

:::note
Lumen has prebuilt images for amd64 and arm64 at
`ghcr.io/snapetech-org/seerrng-lumen`. The examples use `:latest`; use `:v3.72.29`
to pin a release. Docker downloads the image when you start it.
:::

## Choose the interface you want

| Situation | What to do |
| --- | --- |
| Already running SeerrNG | Keep your existing address. Upgrades preserve full SeerrNG. No companion is required. |
| Want the included Lumen | Open `/lumen/` on your SeerrNG server. To make it the home page, use **Full SeerrNG → Settings → General → Default Interface → Included Lumen**, save, then select **Open the saved default interface** to switch this browser. |
| Already configured a Lumen companion | Keep using its existing address, usually port 5080. Select **Configured Lumen companion** in General settings and enter that address if you want SeerrNG’s home page to send people there. |
| Need the native interface | Open `/seerrng` on your SeerrNG server. This works before sign-in. Lumen also has **Open full SeerrNG** on its sign-in page. |

Included Lumen and the companion have separate presentation settings and branding.
The included copy saves under SeerrNG’s existing config volume; the companion uses
its own `/lumen-data` mount. Neither creates another SeerrNG database or changes
requests, accounts, or media-server configuration. Fresh installs start with the
included Lumen after setup.

### Companion permissions: the short version

No additional container is needed for included Lumen. For an independently deployed
companion, download `lumen/compose.lumen-only.yaml`, enter the two SeerrNG addresses,
and create a `.env` file **next to the Compose file**:

```dotenv
PUID=1000
PGID=1000
```

Create the data folder owned by that user, then start:

```sh
mkdir -p lumen-data
sudo chown -R 1000:1000 lumen-data
docker compose up -d lumen
```

When changing an existing container’s UID, stop Lumen first and change ownership of its dedicated data folder and existing files before restarting.

The supplied Compose file uses these host-side values in `user:` and the `/tmp`
tmpfs. **Do not put `user:`, PUID, or PGID under the service’s `environment:`.**
If editing your own stack, this is the complete placement (adapt the addresses and
host data path):

```yaml
services:
  lumen:
    image: ghcr.io/snapetech-org/seerrng-lumen:latest
    user: "1000:1000"
    environment:
      SEERR_INTERNAL_URL: http://seerrng:5055
      SEERR_BROWSER_URL: http://your-server:5055
    ports:
      - "5080:80"
    volumes:
      - ./lumen-data:/lumen-data
    read_only: true
    tmpfs:
      - /tmp:uid=1000,gid=1000,mode=1777
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    restart: unless-stopped
```

The image defaults to UID/GID 101:101 when no Docker user is selected. It supports
1000:1000 directly; it does not remap users through LinuxServer-style container
environment variables. Current images keep nginx’s temporary files under `/tmp`;
the old `/etc/nginx/conf.d` and `/var/cache/nginx` tmpfs workaround is unnecessary.
**Lumen settings for everyone** shows storage problems and the actual UID/GID.
After correcting the mount or ownership, select **Check storage again**; your draft
is preserved. Never use `chmod 777` to work around ownership.


## Before you start

You need **Docker** with the **Compose** plugin.

| Your system                     | What to install                                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Windows or macOS                | [Docker Desktop](https://docs.docker.com/desktop/). Compose is included.                                           |
| Linux (Ubuntu, Debian, Fedora…) | [Docker Engine](https://docs.docker.com/engine/install/) and the Compose plugin (`docker-compose-plugin` package). |
| Synology                        | **Container Manager**. Use **Project** → **Create** and paste the compose file.                                    |
| TrueNAS SCALE                   | **Apps** → **Discover Apps** → **Custom App**, or **Install via YAML** and paste the compose file.                 |
| Unraid                          | The **Compose Manager** plugin, or see [Unraid without Compose](#unraid-without-compose).                          |

To check that Docker is ready, open a terminal (PowerShell on Windows) and run:

```sh
docker compose version
```

If it prints a version number, you're ready.

Now pick the section that fits you:

- [**A. New install**](#a-new-install-seerrng-and-lumen-together): you don't run SeerrNG yet.
- [**B. You already run SeerrNG**](#b-add-lumen-to-an-existing-seerrng): add Lumen next to it.
  Nothing in your SeerrNG changes except one setting, Trust Reverse Proxy.

## A. New install: SeerrNG and Lumen together

### 1. Make a folder and download the compose file

```sh
mkdir seerrng
cd seerrng
curl -o compose.yaml https://raw.githubusercontent.com/snapetech-org/seerrng/main/lumen/compose.yaml
```

No `curl`? Open
[lumen/compose.yaml](https://github.com/snapetech-org/seerrng/blob/main/lumen/compose.yaml),
click **Download raw file**, and save it in the folder as `compose.yaml`.

### 2. Create SeerrNG's config folder

SeerrNG runs as user ID 1000, so its config folder must belong to that user.

On **Linux** (including NAS terminals):

```sh
mkdir seerrng-config
sudo chown 1000:1000 seerrng-config
```

On **Windows or macOS** with Docker Desktop, just create the folder:

```sh
mkdir seerrng-config
```

### 3. Edit two lines

Open `compose.yaml` in any text editor.

- `TZ: Etc/UTC` → your time zone, for example `America/New_York` or `Europe/Berlin`.
- `SEERR_BROWSER_URL: http://localhost:5055` → the address people type to reach this
  machine, keeping `:5055`. For example `http://192.168.1.50:5055`. If you already
  have a domain for SeerrNG, use that, for example `https://seerr.example.com`.

Installed Lumen before these names? The older `SEERR_URL` (now
`SEERR_INTERNAL_URL`) and `SEERR_FULL_URL` (now `SEERR_BROWSER_URL`) still work. If
both are set, the new name wins.

### 4. Start it

```sh
docker compose up -d
```

The first start downloads SeerrNG and builds Lumen. When it's done, the command
returns to the prompt. To check that both containers are running:

```sh
docker compose ps
```

### 5. Set up SeerrNG

Open `http://<this-machine>:5055` and complete SeerrNG's setup wizard: sign in with
your configured Plex, Jellyfin, or Emby account, connect that media server, and
add Sonarr and Radarr. The
[getting started guide](../getting-started/index.mdx) walks through it.

### 6. Turn on Trust Reverse Proxy

Go to **Settings → Network**, turn on **Trust Reverse Proxy**, and save. Then
restart SeerrNG:

```sh
docker compose restart seerrng
```

[Why this matters](#why-trust-reverse-proxy-matters).

### 7. Open Lumen

Go to `http://<this-machine>:5080` and sign in. Share this address with your users.

Lumen reads SeerrNG's enabled sign-in methods. Jellyfin users can use their
Jellyfin username/password or Quick Connect; a Quick Connect-only policy hides
password sign-in. Emby uses its username/password flow. Local SeerrNG accounts
remain available when enabled. Playback buttons open the configured media
server; Plex app links remain specific to Plex.

Books and Audiobooks use the format-specific SeerrNG feeds and preserve each
returned provider/service ID. **In library** reads scanned book-service inventory,
including ChaptarrNG titles matched to Audiobookshelf, rather than filtering
only popular titles. Book search and ordinary requests do not require the
optional companion. Configure and scan both formats as described in
[book services](settings/services.md).

If you want people to reach it from outside your home, continue with
[Put Lumen behind your reverse proxy or tunnel](#put-lumen-behind-your-reverse-proxy-or-tunnel).

## B. Add Lumen to an existing SeerrNG

Your SeerrNG and its settings stay as they are. You're adding one container.

### 1. Find SeerrNG's address

Lumen needs an address it can reach SeerrNG on. Which one depends on how SeerrNG runs:

| How SeerrNG runs                                                       | `SEERR_INTERNAL_URL` to use                                                          |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| In Docker Compose, and you'll add Lumen **to the same compose file**   | `http://<seerrng service name>:5055`, for example `http://seerrng:5055`              |
| In Docker, but in a separate compose file or `docker run`              | `http://<machine's LAN IP>:5055`, for example `http://192.168.1.50:5055`             |
| Installed directly (Windows, Linux package, Snap…) on the same machine | `http://host.docker.internal:5055` on Docker Desktop, otherwise the machine's LAN IP |
| On another machine                                                     | `http://<that machine's IP>:5055`                                                    |

If you changed SeerrNG's port, use your port instead of 5055.

### 2a. SeerrNG is already in a compose file

Add the `lumen` block under `services:` in that file, lined up with your existing
`seerrng:` service:

```yaml
services:
  seerrng:
    # ...your existing SeerrNG settings stay as they are...

  lumen:
    image: ghcr.io/snapetech-org/seerrng-lumen:latest
    container_name: lumen
    environment:
      SEERR_INTERNAL_URL: http://seerrng:5055 # your SeerrNG service name and port
      SEERR_BROWSER_URL: http://192.168.1.50:5055 # where people open full SeerrNG
      LUMEN_TRUSTED_PROXIES: ''
    ports:
      - 5080:80
    restart: unless-stopped
```

Then run `docker compose up -d` in that folder.

### 2b. Anything else: use the Lumen-only file

This file installs Lumen alone. It works wherever SeerrNG runs: Docker, a Linux
package, Windows, or another machine.

```sh
mkdir lumen
cd lumen
curl -o compose.yaml https://raw.githubusercontent.com/snapetech-org/seerrng/main/lumen/compose.lumen-only.yaml
```

No `curl`? Open
[lumen/compose.lumen-only.yaml](https://github.com/snapetech-org/seerrng/blob/main/lumen/compose.lumen-only.yaml),
click **Download raw file**, and save it in the folder as `compose.yaml`.

Open `compose.yaml` in a text editor and change both addresses:

- `SEERR_INTERNAL_URL`: from the table in step 1, for example `http://192.168.1.50:5055`.
- `SEERR_BROWSER_URL`: where people open full SeerrNG in their browser. This is often
  the same address, or your SeerrNG domain.

Then start it:

```sh
docker compose up -d
```

### 3. Turn on Trust Reverse Proxy

In full SeerrNG, go to **Settings → Network**, turn on **Trust Reverse Proxy**,
save, and restart SeerrNG. If it's already on because SeerrNG was behind a proxy
before, leave it on.

### 4. Try it, then move people over

Open `http://<this-machine>:5080` and sign in. Both interfaces work side by side,
so you can try Lumen for as long as you like before telling anyone.

When you're happy with it:

- **On your home network only**, share the new address (port 5080).
- **With a domain, reverse proxy or tunnel**, point it at Lumen instead of
  SeerrNG. See the next section. Your users keep the same address and see Lumen
  the next time they open it.

## Put Lumen behind your reverse proxy or tunnel

If people reach SeerrNG through a domain such as `https://requests.example.com`,
make that domain point at **Lumen** instead. Then give full SeerrNG its own address
(a second subdomain, or LAN only) and set `SEERR_BROWSER_URL` to it.

You need to change two things.

### 1. Point the proxy at Lumen

Change the proxy's target from SeerrNG to Lumen:

| Proxy                               | Old target                        | New target                                                     |
| ----------------------------------- | --------------------------------- | -------------------------------------------------------------- |
| Cloudflare Tunnel (public hostname) | `http://seerrng:5055`             | `http://lumen:80`, or `http://<LAN IP>:5080`                   |
| Nginx Proxy Manager                 | `seerrng` port `5055`             | `lumen` port `80`, or LAN IP port `5080`                       |
| Caddy                               | `reverse_proxy seerrng:5055`      | `reverse_proxy lumen:80`                                       |
| Traefik                             | SeerrNG's router labels           | Move the labels to `lumen`, with `loadbalancer.server.port=80` |
| SWAG / plain nginx                  | `proxy_pass http://seerrng:5055;` | `proxy_pass http://lumen:80;`                                  |

Container names such as `lumen` only work when the proxy and Lumen are on the same
Docker network. Otherwise use the LAN IP and port 5080.

### 2. Tell Lumen to trust the proxy

Lumen ignores visitor-address headers unless they come from a proxy you list. This
is deliberate: otherwise anyone could pretend to be any address.

If you skip this step, everything still works, but SeerrNG sees every visitor as the
proxy's address. Everyone then shares one sign-in rate limit, and SeerrNG's logs
show the same address for all users.

Find your proxy's address:

- **Proxy on another machine:** that machine's IP, for example `192.168.1.10`.
- **Proxy in Docker on the same machine:** the Docker network's subnet. Run
  `docker network inspect <network> --format '{{range .IPAM.Config}}{{.Subnet}}{{end}}'`.
  For the default network use `bridge`. For a compose project use
  `<folder name>_default`, for example `seerrng_default`. You'll get something like
  `172.18.0.0/16`.

Prefer the proxy container's fixed address on a dedicated network when possible.
Trusting a whole Docker subnet also trusts every other container on that network
to report visitor identities. Keep untrusted containers off that network.

Then set it on the Lumen service and run `docker compose up -d` again:

```yaml
services:
  lumen:
    # ...the rest of Lumen's settings...
    environment:
      LUMEN_TRUSTED_PROXIES: 172.18.0.0/16 # your proxy's IP or subnet; separate several with commas
      LUMEN_REAL_IP_HEADER: X-Forwarded-For # Cloudflare Tunnel: CF-Connecting-IP
```

`LUMEN_REAL_IP_HEADER` is the header your proxy puts the visitor's address in:

| Proxy                                                  | `LUMEN_REAL_IP_HEADER`          |
| ------------------------------------------------------ | ------------------------------- |
| Cloudflare Tunnel (`cloudflared`)                      | `CF-Connecting-IP`              |
| Nginx Proxy Manager, SWAG, Caddy, Traefik, plain nginx | `X-Forwarded-For` (the default) |

:::warning
Trust only your proxy. Don't use `0.0.0.0/0`, and don't list your whole LAN unless
the proxy really is somewhere on it with no fixed address. Anything you list can
claim to be any visitor.
:::

To check it works, sign in through your domain, then look at SeerrNG's logs
(`docker compose logs seerrng`). Sign-ins should show your real public address,
not a `172.x` or LAN address.

## Why Trust Reverse Proxy matters

SeerrNG limits failed sign-ins per visitor address. With Lumen in front, every
request reaches SeerrNG from Lumen's container. Lumen passes on the real visitor's
address, but SeerrNG only reads it if **Trust Reverse Proxy** is on. With it off,
SeerrNG treats all your users as one visitor, and a few wrong passwords can lock
out everyone for a while.

With Trust Reverse Proxy on, SeerrNG believes whatever sits directly in front of
it. Direct clients reaching SeerrNG can therefore supply forwarding headers too,
including clients on your home network. Keep SeerrNG's own port (5055) off the
internet and restrict direct access to trusted administrators: don't port-forward
it or point a public tunnel at it. To allow access only from the Docker host,
publish it as `127.0.0.1:5055:5055` and use it from that machine or over SSH.
Lumen still reaches SeerrNG over their shared Docker network.

## Admin defaults for everyone (optional)

Each user can turn parts of Lumen on and off on their **You** page: Discover rows,
quick request on posters, whole-series requests, narrator choice for audiobooks,
and showing books at all. You can set the defaults, and lock any of them, with a
`lumen-config.json` file. The same file sets the sign-in page, the logo and the
browser tab icon.

The easiest way: sign in to Lumen as an admin, open **You → Lumen settings for
everyone**, pick what you want, and press **Save for everyone**. The page starts
from the settings you already have. For the **Save** button, Lumen needs a folder
it may write to:

1. Next to `compose.yaml`, create the folder and give it to Lumen's user (101):

   ```sh
   mkdir lumen-data && sudo chown 101:101 lumen-data
   ```

   Rather keep the folder as your own user (for example 1000), like your *arr
   containers? Put `PUID` and `PGID` in a `.env` file next to `compose.yaml`:

   ```sh
   PUID=1000
   PGID=1000
   ```

   and own the folder with `chown 1000:1000 lumen-data`. The example
   `compose.yaml` passes them to Lumen as `user: "${PUID:-101}:${PGID:-101}"`.
   Lumen never runs as root, so they go in `user:` rather than under
   `environment:` as on linuxserver images (those start as root to switch
   users). With your own compose file, add that `user:` line under `lumen`, at
   the same level as `environment:`.

2. In `compose.yaml`, remove the `#` from `volumes:` and the `./lumen-data` line
   under `lumen`, then run `docker compose up -d`.

Only SeerrNG admins can save; Lumen checks with SeerrNG before writing. Settings
saved this way win over a `lumen-config.json` mounted as below.

With that folder, the page also has **Upload** buttons for the logo and the tab
icon (PNG, JPEG, WebP, SVG or ICO, up to 2 MB). Lumen keeps the image in
`lumen-data/branding` and fills in its address, so there's no branding folder to
mount. Earlier uploads are retained because saved settings or another administrator's
unsaved changes may still reference them; uploading a replacement does not delete
the current logo before its settings are saved.

**Member Experience → Branding** also lets you style the visible name with a
name color, accent text and color, weight, and size. The preview uses the same
presentation as the sidebar and sign-in page. **Reset Name Styling** restores
the default appearance. The browser tab uses the plain display name.

On included Lumen, **Native Branding** controls branding for native SeerrNG.
Select **Share Lumen Branding** to reuse images uploaded to included Lumen, or
**Use Separate Images** to upload a wide native logo and a compact icon.
Select **Official Branding** to reset both native surfaces. Native uploads are
stored on the SeerrNG configuration volume and support PNG, JPEG, and WebP.

Without that folder, the page offers **Download lumen-config.json** instead, and
you put the file in place by hand:

1. Save this as `lumen-config.json` next to `compose.yaml`, and change what you like:

   ```json
   {
     "seerrPublicUrl": "https://seerr.example.com",
     "mediaServer": "auto",
     "loginStyle": "form",
     "branding": {
       "name": "Movie Night",
       "logo": "/branding/logo.png",
       "icon": "/branding/icon.png",
       "logoShape": "rounded"
     },
     "mediaServerName": "Movie Night Server",
     "defaults": {
       "narratorChoice": true,
       "hoverRequest": true,
       "wholeSeriesDefault": true,
       "showBooks": true,
       "requestOptions": true,
       "theme": "dark",
       "rows": { "genres": true, "comingSoon": true }
     },
     "locked": []
   }
   ```

   - `seerrPublicUrl` is the full-SeerrNG link shown on the **You** page.
   - `loginStyle`: `"form"` puts the username and password boxes straight on the
     sign-in page for Jellyfin and Emby, with no media server names, so family
     members just type their details. Leave it out for the usual
     **Continue with Jellyfin** button. Plex always uses its pop-up.
     In the PR604 update planned after v3.72.23, the usual buttons remember this
     phone or browser’s last successful
     password sign-in method (Jellyfin/Emby or email) and opens that form next time.
     `"loginStyle": "form"` always opens the media-server form instead. The other
     enabled methods stay a tap away; Plex and Quick Connect never start unprompted.
   - `branding`: `name` replaces "SeerrNG" next to the logo and in the browser
     tab (`""` hides the text; without it Lumen uses SeerrNG's application title).
     `logo` replaces the SeerrNG squircle, and `icon` is the browser tab and iOS
     home-screen icon. Use files you mount into Lumen (step 2) or `https://`
     addresses.
     `logoShape` frames the logo: `"rounded"` (a rounded square, the default),
     `"circle"`, or `"raw"` (the file as it is: transparent, uncropped, and as
     wide as it is).
   - `mediaServerName` replaces "Plex", "Jellyfin" or "Emby" in every label,
     filter and the sign-in page, for example `"On Movie Night Server"`. Leave it
     out to keep the real name.
   - `requestOptions`: admins and request managers get a sheet to pick the
     Radarr/Sonarr server, quality and folder when they use **Request** on a
     poster. Set it to `false` for one-click requests for them too. Everyone else
     always gets one-click requests.
   - Put setting names in `locked` to stop users changing them, for example
     `"locked": ["showBooks"]`.

2. In `compose.yaml`, remove the `#` from `volumes:` and the `./lumen-config.json`
   line under `lumen`.
   For your own logo and icon, put the images in a `branding` folder next to
   `compose.yaml` and also uncomment the `./branding` line.
3. Run `docker compose up -d`.

Create the file **before** you uncomment those lines. If the file is missing, Docker
creates a folder with that name instead, and Lumen ignores it.

## Choosing Plex, Jellyfin, or Emby

By default, Lumen follows `mediaServerType` from SeerrNG's public settings.
The `mediaServer` key in `lumen-config.json` can be `auto`, `plex`, `jellyfin`,
or `emby`. An explicit choice controls Lumen's labels and offered server
sign-in; it does not reconfigure SeerrNG or bypass its authentication policy.
The You page shows the selected server and whether it follows SeerrNG or an
administrator override. Reload after changing this configuration.

Jellyfin supports username/password and Quick Connect; Quick Connect-only
policy goes directly to a code. Emby supports username/password. The recovery
link uses the configured password-reset URL or the server's own reset page.
Recovery URLs must use HTTP(S) without embedded credentials. If public settings
cannot load, Lumen offers Retry instead of guessing which sign-ins are enabled.

If Lumen names the wrong server, check SeerrNG's selected media server and any
`mediaServer` override. Expired Quick Connect codes can be retried with a new
code. Cancel stops polling, including a request still waiting for a response.
The Movies/Series availability filter uses `show=have`; old `show=plex` links
remain supported. The saved `newOnPlex` preference key is retained for existing
preferences and administrator locks.

## Updating

Run this in the folder with `compose.yaml`:

```sh
docker compose pull
docker compose up -d
```

`pull` downloads the current published images, including Lumen. Users get the
new version the next time they open or refresh it. With the Lumen-only file,
update your separate SeerrNG installation the way you always have. If you chose
the optional local build, use `docker compose build --pull` before `up -d` instead.

## Switching back

Lumen changes nothing in SeerrNG, so going back takes two steps:

1. Point your proxy or tunnel back at SeerrNG, or tell people the old address again.
2. Stop Lumen with `docker compose stop lumen`, or delete its service from the file
   and run `docker compose up -d --remove-orphans`.

You can leave **Trust Reverse Proxy** on if SeerrNG is still behind a proxy.
Otherwise turn it off.

## Troubleshooting

**I still see the old version (or full SeerrNG) after switching.**
Your browser cached it. Refresh the page. On a phone, close the tab or installed
app completely and reopen it. If you had full SeerrNG installed as an app on the
home screen, open it once and it switches to Lumen.

**"502 Bad Gateway", or sign-in fails straight away.**
Lumen can't reach SeerrNG, which means `SEERR_INTERNAL_URL` is wrong. Check it from inside
the Lumen container:

```sh
docker compose exec lumen wget -qO- http://seerrng:5055/api/v1/status
```

Replace the address with your `SEERR_INTERNAL_URL`. It should print SeerrNG's version. If it
doesn't, use the LAN IP instead of a container name, or the other way round.

**Lumen exits right after starting.**
Run `docker compose logs lumen`. A message about `LUMEN_TRUSTED_PROXIES` or
`LUMEN_REAL_IP_HEADER` means a value isn't allowed. Proxies must be IPs or CIDRs
separated by commas. The header must be `X-Forwarded-For`, `CF-Connecting-IP` or
`X-Real-IP`.

**SeerrNG won't start: "permission denied" on `/app/config`.**
The config folder doesn't belong to user 1000. On Linux, run
`sudo chown -R 1000:1000 seerrng-config`.

**Settings, Users or Issues pages go to the wrong address.**
Those pages live in full SeerrNG. Set `SEERR_BROWSER_URL` to the address people use
to open it, then run `docker compose up -d`. Full SeerrNG on a different address
has its own sign-in, so admins sign in there once as well.

**Everyone got "too many attempts" at once.**
SeerrNG is seeing every user as one address. Turn on **Trust Reverse Proxy**
([step 6](#6-turn-on-trust-reverse-proxy)) and, behind a proxy, set
`LUMEN_TRUSTED_PROXIES`.

**The optional local Lumen build fails, mentioning `git`.**
Docker needs Git to build from a GitHub address, and some NAS systems don't have it.
Download the repository instead (`git clone https://github.com/snapetech-org/seerrng.git`,
or **Code → Download ZIP** on GitHub and unzip it) into the folder with `compose.yaml`.
If using the ZIP download, rename the extracted folder to `seerrng`.
Then change the `build:` line to `build: ./seerrng/lumen`.

**Watch on Plex opens the Plex home screen instead of the title.**
Update Lumen. Older builds used a link the Android Plex app ignores.

## Unraid without Compose

Add Lumen as a container using **Add Container** with these settings:

1. Use the published image; no local build is needed.
2. **Add Container**:
   - **Repository:** `ghcr.io/snapetech-org/seerrng-lumen:latest`
   - **Network type:** bridge
   - **Port:** container port `80`, host port `5080`
   - **Variables:** `SEERR_INTERNAL_URL` = `http://<Unraid IP>:5055`, and `SEERR_BROWSER_URL`.
     Add `LUMEN_TRUSTED_PROXIES` = `172.17.0.0/16` and `LUMEN_REAL_IP_HEADER` =
     `CF-Connecting-IP` if a Cloudflare Tunnel container on the default bridge sits
     in front of it.
3. To update, use Unraid's container update action to pull the current image.

### ROMarrNG-only Games (PR604 update after v3.72.23)

The upcoming Lumen update supports console catalogs from ROMarrNG without requiring
QuestarrNG. It shows the enabled, accessible console categories and leaves PC games
out when QuestarrNG is not connected. Temporary catalog failures keep an error and
Retry available; denied categories remain hidden. SeerrNG still enforces request
permissions, quotas, approvals and service destinations.

## Sources and attribution

This guide is maintained for SeerrNG by snapetech and SeerrNG contributors.
Inherited Seerr, Jellyseerr and Overseerr work retains its original credit; see
[NOTICE](https://github.com/snapetech-org/seerrng/blob/main/NOTICE.md) and the
[upstream source ledger](https://github.com/snapetech-org/seerrng/blob/main/UPSTREAM_ATTRIBUTION.md).

Feature context and source credit (a report or proposal does not by itself prove
that upstream or a released SeerrNG version implements the behavior):

- [SeerrNG Lumen contribution #458](https://github.com/snapetech-org/seerrng/pull/458) — [@ncbudd](https://github.com/ncbudd).
- [upgrade-routing report #629](https://github.com/snapetech-org/seerrng/issues/629).

[Back to the Seerr / SeerrNG feature comparison](../feature-comparison.md).
