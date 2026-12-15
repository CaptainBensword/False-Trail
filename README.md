# False Trails

False Trails is a browser-based first-person exploration demo set in the Fantasy Market Village. Explore the village, find the old well, and examine a keepsake to uncover a local tale.

## Run locally

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite. Use a mouse and keyboard for the intended experience.

## Controls

| Input | Action |
| --- | --- |
| WASD | Move |
| Mouse | Look |
| Space | Jump |
| R or double-tap W | Sprint |
| Shift | Dash (costs stamina; cooldown applies) |
| E | Examine the keepsake when nearby |
| I | Open or close your satchel |
| Escape | Pause and release the mouse |

Mouse sensitivity and sound volume are adjustable in Settings and saved in this browser.

## Build and deploy

```sh
npm run build
npm run preview
```

The GitHub Actions workflow builds and deploys the site to GitHub Pages on pushes to `main`. Vite derives the Pages base path from the repository name, so repository renames are handled automatically. After the first successful deployment, enable **Settings → Pages → Build and deployment → GitHub Actions** if Pages is not already configured.

## Village asset

The Fantasy Market Village model is in `assets/worlds/fantasy-market-village.glb`. It was created by Vinish.Dev and is used under CC BY 4.0; see [the asset attribution](assets/worlds/README.md).
