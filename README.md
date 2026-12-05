# TerraFauna

An interactive static web atlas and offline-ready wildlife field lab for comparative zoology, evolutionary taxonomy, IUCN conservation tracking, and real bioacoustic signal analysis.

**Live Demo:** https://animal-tree.mandeepbandla.workers.dev/

## Overview

TerraFauna organizes curated taxonomic profiles along a scroll-driven botanical evolutionary tree, paired with an interactive database & filter drawer, deep zoological dossiers, live FFT oscilloscope/spectrogram scopes, side-by-side species comparison, life-list sighting tracking, and offline browser storage.

### Highlights

- **Curated Species Catalog**: 116 curated taxa spanning mammals, domestic species & breeds, birds, reptiles, snakes, amphibians, marine fauna, monotremes, and insects.
- **Wildlife Field Lab (`Workspace → Field Lab`)**:
  - **Call ID Quiz**: Blind acoustic identification quiz with spectrum/taxonomy/biome clues, live oscilloscope & spectrogram scopes, and persistent streak/accuracy tracking.
  - **Sound Matcher**: Browser-native microphone capture or audio upload using a Hann-windowed radix-2 FFT (`js/soundAnalyzer.js`) to extract dominant peak frequency, active band, centroid, and pulse rate and rank matching species calls.
  - **3-Step Trait Key**: Filter fauna interactively by body covering/group, diet/guild, and activity/climate.
- **Life List & Side-by-Side Comparison**: Mark observed species (`Spotted`) with a filterable drawer tag, pin any two species to compare lineage divergence rank, habitat, diet, anatomy, and vocal frequencies side by side.
- **Personal Custom Entries (`Add Animal`)**: Record comprehensive, non-duplicating local entries across Taxonomy, Habitat & Climate, Diet & Ecology, Anatomy & Behavior, Media & Bioacoustics, and Reference Links—with optional **Auto-fill from GBIF & Wikipedia**, **Record Mic**, **Detect Freq**, and **Export / Import JSON** field packs (`localStorage` & `IndexedDB`).
- **Authentic Wildlife Audio**: 66 verified local recordings in `audio/` with per-animal audio scopes inside Explore dossiers and persistent drawer transport controls (`Pause`, `Stop`).
- **Offline PWA & Themes**: Installable manifest + Service Worker shell caching (`manifest.webmanifest`, `sw.js`), Light/Dark/System modes, `Editorial` & `Glossy` surfaces, and 7 color palettes.

## Project Structure

```text
.
├── index.html            # Main application entry point
├── manifest.webmanifest  # Installable PWA manifest
├── sw.js                 # Service worker for offline app shell & audio caching
├── assets/               # App icon and static vector branding
├── css/                  # Theme palettes, layout rules, Editorial & Glossy styles
├── js/                   # Core app, catalog datasets, Field Lab, DSP analyzer & stores
├── audio/                # Verified wildlife audio recordings (.ogg, .oga, .mp3, .wav)
├── dev-server.js         # Zero-dependency local Node.js static dev server
├── package.json          # Local dev scripts and metadata
├── _headers              # Cloudflare Pages cache & security headers
└── README.md
```

## Run Locally

Requires Node.js (static HTML/CSS/ES modules with no build step or npm dependencies):

```bash
node dev-server.js
```

Then open `http://localhost:8000` in your browser.

## Deploy to Cloudflare Pages (Recommended with GitHub)

TerraFauna is a pure static site with zero build dependencies (`index.html` at repository root):

1. Push this repository to GitHub.
2. In the **Cloudflare Dashboard**, go to **Workers & Pages -> Create -> Pages -> Connect to Git**.
3. Select your GitHub repository and configure:
   - **Production branch**: `main`
   - **Framework preset**: `None`
   - **Build command**: *(leave blank)*
   - **Build output directory**: `/` *(or leave blank / root)*
4. Click **Save and Deploy**. Every future `git push` to `main` automatically deploys an update.

> **Note**: Because all asset and `audio/` links use relative paths (`./audio/...`), the site also works cleanly on **GitHub Pages** subpaths if needed.
