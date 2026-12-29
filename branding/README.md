# SeerrNG artwork

[@ncbudd](https://github.com/ncbudd) designed both original icons and contributed Lumen.

| Default squircle | Circular alternate |
| --- | --- |
| <img src="./Icon1.webp" width="160" alt="SeerrNG squircle"> | <img src="./icon2.webp" width="160" alt="SeerrNG circle"> |

Keep both WebPs as supplied. `Icon1.webp` feeds the app and package assets, except
for the Lumen files below.
The lettering and poster caption come from the existing SeerrNG assets. See
[NOTICE.md](../NOTICE.md) for attribution.

From the repository root, install the locked dependencies and run
`node scripts/generate-app-icons.mjs` to refresh the assets.
Run `node scripts/generate-app-icons.mjs --check` to compare the generated
files with the checked-in versions. The generator uses Sharp and the system
font for the NG text in the PNG wordmark.

The regular exports crop the unused outer margin. Maskable and adaptive
icons leave room for launcher cropping. Apple icons use an opaque background.
The notification badge uses the light parts of the design as an alpha mask.

## Lumen

Lumen draws the same design for each place it appears. The sources are in `lumen/`.

| Source | Used for |
| --- | --- |
| `sidebar-light.webp`, `sidebar-dark.webp` | Round mark in the sidebar, by theme |
| `sign-in-light.webp`, `sign-in-dark.webp` | Tile on the sign-in page, by theme |
| `sidebar-light.webp` | Browser tab |
| `home-screen.webp` | iPhone and iPad home screen, with filled corners |
| `maskable.webp` | Android home screen, with filled corners and room for cropping |

The 192 and 512 pixel app icons and the notification icon use `Icon1.webp`.

## Visual checks

Compared the production Lumen build against `7b9e9e6` in Chromium with
fixture accounts at 390 × 844 and 1440 × 900. The sign-in page (`/`),
password reset (`/resetpassword`), navigation on `/requests` and the
`/me/lumen` preview retained the 30 × 30 mark, adjacent geometry and
button positions without horizontal overflow. On the phone layout the
navigation check used the open drawer. Custom image shapes and invalid
URL fallbacks were tested separately on four emulated viewports.

The full, stacked and compact marks were also rendered in isolation.
Platform checks covered file dimensions, transparency and resource
references. These checks exclude a full Next.js session and physical
Android and iOS launcher tests.
