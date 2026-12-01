# Changelog

Notable changes to Halation. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [2.0.0] - 2026-12-01

### Added

- **Flowers: roses.** A third flower in three forms: **Classic** (a high, spiralled heart with outer petals rolling back to points), **Garden** (a full, cupped bloom of many petals) and **Wild** (five open petals around a crown of golden stamens). Roses grow on a thorny stem with side shoots for extra blooms and buds, sepals and a hip under each bloom, and compound leaves of serrated leaflets. They work with every material, backdrop and motion, unfold from a bud when a link is opened, and travel in short links like the other flowers.
- **Flowers: bouquets.** Build a bouquet from roses, lilies and lotus blooms (each in its own form and colors), with **Baby’s breath**, **Eucalyptus**, **Lavender** and **Berries** tucked in between, and rose leaves round the edge. Wrap it in a florist’s **Cone**, **Layered** sheets, a **Ribbon** alone or leave it **Loose**; the wrapping has an outer and an inner layer, each matte **Paper**, **Sheer** organza, **Mesh** or **Lace**, in any color, tied with a ribbon and bow.
- **Flowers: Surprise me** (top bar, or `R`): a new flower of any kind, or a new bouquet built from florist themes.
- Starters: **Red Rose**, **Garden Rose**, **Dozen Red Roses** and **Blush Bouquet**.

### Changed

- **Flowers is out of beta.** It is now a full part of Halation alongside the animated backgrounds.

## [1.4.0] - 2026-12-01

### Added

- **Flowers: backdrop styles.** The backdrop in the Scene tab comes in six styles: **Gradient** (now at any **Angle**), **Glow** (light behind the flower that fades to the edges), **Solid**, **Spotlight** (a pool of light on the wall, aimed from where the light comes), **Bokeh** (out-of-focus lights that drift only while the flower sways) and **Horizon** (a sky, a glow along the horizon and the ground below). Glows, spotlights and horizons can be sized and moved, and **Texture** adds a fine paper grain to any style.
- **Flowers: a backdrop library of 24**, a row per mood: soft walls, glows, spotlights, bokeh, horizons and deep walls. Each tile previews its style, and one tap applies it (one undo step).

### Changed

- **Shorter flower links.** A sent flower's link is now a few dozen characters instead of several hundred: it names the starter design it came from and only the changes made to it, packs the note's text more tightly, and uses a short address (`/f/`) that shows an "A flower for you" preview when pasted into a chat. Links sent before still open.
- The **Tiger Lily**, **Blush Veil Lotus** and **Golden Asiatic** starters now stand in front of a spotlight, a glow and a horizon. Flowers you've saved or sent look exactly as before.
- The message card on a received flower, and the frosted panels, pick their light or dark glass from the backdrop color where they actually sit.
- **Flowers: Veil** petals read as pale, glowing tissue: the body is lighter and more see-through, so overlapping petals show through each other, and the veins come in three orders (main veins, their forks and a fine net between them). Margins are a thin, crisp line in the edge color with a short flush inside it, and lotus leaves are translucent with a net of curved veins.
- **Flowers: Natural** petals have crisp margin colors that run out a little along the veins instead of a soft blur, a throat color that spreads along the veins, raised spots with irregular outlines, veins in a deeper shade of the petal color, and shade between petals that keeps the petal's color instead of turning grey.

## [1.3.0] - 2026-12-01

### Changed

- **Surprise me** covers far more ground: retro stripes and sunbursts, sprayed-paint gradients, layered paper, long-exposure trails, lines seen through glass, double panes, part-frame glass, pale airy looks and off-center spotlights. Flows and silhouettes are framed off-center more often, palettes include pastels and two-hue pairs, remixes often keep a look's light and dark structure in new colors, and a direction stays away for the next few presses.
- **A new interface.** The artwork fills the window, lit by a soft glow of its own colors, and every control floats above it on frosted glass that darkens over bright artwork to stay readable.
- **Looks** moved into a dock below the canvas, next to the timeline. **All looks** opens every built-in look and your saved **My looks** at once, and the look's name at the top left marks it once you change it (click it to browse).
- **Settings** are organized in tabs, one section at a time, and every slider is a bar you can click or drag anywhere along. Double-click a setting to reset it.
- A **Help** menu gathers the tutorial, keyboard shortcuts, user guide and source code.
- On a first visit, desktops open on a widescreen canvas with the Berry Wave look. Phones still open in portrait, and returning visitors keep their last session.
- On phones and portrait tablets, looks and the timeline sit in a dock at the bottom and **Edit** opens the settings as a sheet.

### Added

- **Flowers (beta)**: a new mode for designing a 3D flower and sending it to someone. Open it from **Flowers** in the top bar (in the **Help** menu on phones).
  - Lilies in four kinds (oriental, trumpet, tiger and asiatic) and the lotus in three forms (bowl, cup and open), with blooms, buds, stem, leaves and stamens, and petals you can curl, ruffle, widen and lengthen.
  - Three materials: **Natural**, **Pearl** (white nacre with holographic bands along the grain and tiny jewel beads) and **Veil** (see-through petals with fine veins and colored edges).
  - Drag to turn the flower any way you like (two fingers also twist it on a phone), zoom in, and let it sway in a light breeze. The light, backdrop colors, shadow and vignette are yours to set.
  - **Send**: add a short note (to, message and from) and copy or share a link. It opens full screen, the flower blooms, and the note appears. The note travels inside the link and isn't stored anywhere.
  - **Download** the flower as a PNG sized for phones, squares or desktops, with or without the note.
  - Eight starter designs.
- **Full-screen links**: in **Share**, choose **Full screen** to copy a link that shows only the moving look, filling the screen, for live wallpaper apps such as Lively or a kiosk page. An option lets the mouse pan and move objects.
- **Surprise me options**: the arrow next to **Surprise me** locks the parts you like, so new looks keep them (a dot on the arrow shows locks are on). **Auto** shows a new look every couple of seconds, and a full-screen link can make a new look by itself every day or every time it opens.
- The tutorial covers Surprise me's options and sharing.
- A [render service](docs/RENDER-SERVICE.md) that creates and renders images over HTTP, for scripts and automation tools.
- `L` opens all looks.
- **Support**: a Buy Me a Coffee button in the top bar and Help menu, a link in the README, and a Sponsor button on the GitHub repository, for anyone who wants to support Halation.
- A **GitHub** link in the top bar, and a preview image when the app is shared on social sites.
- Anonymous usage statistics on the official site through [GoatCounter](https://www.goatcounter.com): visits, plus how often people export, pick looks, press Surprise me, share and take the tutorial. No cookies or personal data, nothing is counted with Do Not Track or Global Privacy Control, and local copies and forks send nothing. See [Privacy](docs/GUIDE.md#privacy).

## [1.2.0] - 2026-10-16

### Added

- **Objects**: up to six spheres, pills, panes and chain links floating in front of any flow, each in **glass** or a **solid** material with its own shape, color (a palette color, any color, or a gradient from the library), size, position and rotation. Glass objects refract, frost and tint what is behind them, reflect the scene along their edges and cast soft, colored shadows. Drag an object on the canvas to move it.
- **None** flow: no moving pattern, just a still background in a plain color or a linear, radial or conic gradient, with the gradient library at hand. **Ripple** bends the gradient into moving waves (wavy stripes, wobbly rings, swaying rays) and **Center** places radial and conic gradients.
- **Speckle** in Finish: scatters the image into grainy speckles, like sprayed paint or a riso print.
- Composition controls: **Position** and **Angle** for Silhouette forms, and **Focus** for the vignette, which moves its bright center onto the focal point.
- **Tutorial**: a guided tour of the basics from the new Tutorial button in the top bar. It spotlights each part of the interface, moves on when you try what it suggests, and can be ended at any time.
- 29 new looks: Indigo Harp, Ember Bow, Moss Reeds, Mercury Silk, Emerald Pour, Berry Wave, Neon Contours, Navy Rings, Pearl Orbs, Onyx Prism, Opal Wave, Cobalt Flutes, Indigo Satin, Ivory Matrix, Neon Hourglass, Amber Smoke, Night Survey, Pearl Marble, Blue Mercury, Azure Spray, Violet Aurora, Thermal Bloom, Molten Glow, Dusk Horizon, Coral Arcs, Tangerine Groove, Zebra Swirl, Sky Sunburst and Saffron River.

### Changed

- **Posterize** bands now have crisp, antialiased edges, and **Repeat** goes up to 40 for fine stripes and sunburst rays.
- The **Shapes** flow pattern is now part of **Objects**. Looks and share links made with it open with no flow, a gradient background and the same objects, and look the same.
- **Surprise me** has a new art direction built around frosted glass objects.

### Removed

- The Holo Chrome, Light Speed, Neon Rain, Plum Halftone, Lilac Waves, Peach Streaks, Teal Blocks, Dusk Pool, Slate Quilt, Pearl Waves, Riso Print, Terracotta Mosaic and Saffron Ink looks.

### Fixed

- A thin black line could cross Wavy glass, and Surface gloss could turn black, when the light stood straight above a flute or the surface.

## [1.1.0] - 2026-10-14

### Added

- **Threads** flow pattern: thin lines of light with depth of field and travelling streaks, which can converge into an hourglass or a starburst.
- **Silhouette**: shapes any flow into a sculpted ribbon, wave or blob over a backdrop color.
- **Surface** section with new **Chrome**, **Liquid**, **Iridescence** (thin-film interference) and **Sparkle** effects.
- **Moiré** screen: fine engraved lines that bend with the image, with an optional second layer for interference fringes.
- **Streaks** in Finish: zoom, spin or directional motion blur.
- **Aberration style**: Orbit fringes around the center, in addition to the radial Lens style.
- Five new looks: Moiré Ribbon, Liquid Glass, Holo Chrome, Light Speed and Prism Filaments.

### Changed

- **Surprise me** now picks one coherent art direction at a time (gradient, fluted glass, glass blocks, weathered glass, print screens, liquid metal, liquid glass, light trails, neon ribbons, sculpted forms, or a variation of a built-in look), with palettes chosen to suit it. It renders a few candidates offscreen and keeps the best, so washed-out, blown-out or noisy results are rare.
- The section dice change one material at a time in Surface and leave the color grading alone in Finish.
- Relief and Gloss moved from Color to the new Surface section. Saved looks and share links are upgraded automatically.
- Chromatic aberration is now spectral, giving smooth rainbow fringes instead of three separate color copies.
- The flow shader shares one noise evaluation between patterns, which keeps first-load shader compilation fast.

## [1.0.0] - 2026-10-05

First public release.

### Added

- **Flow**: silk, light bands, mesh gradients, ribbons, lit shapes, a real-time fluid simulation you paint with the mouse, and image input.
- **Color**: gradient editor with OKLab blending, a palette library and generator, repeats, posterize, animated color cycling, and relief and gloss lighting.
- **Glass**: nine physically based glass types (reeded, wavy, rings, glass-block tiles, hammered, water, crystal, rain and pyramids) with adjustable index of refraction, frost, streaks, dispersion, caustics, Fresnel reflections, tint, partial panes and a stacked second pane.
- **Screen**: halftone, line screens, LED matrix, CRT, mosaic, topographic contours and dither.
- **Finish**: grading, film grain, vignette, bloom, chromatic aberration and a grid overlay.
- **Export**: PNG (8- and 16-bit), JPEG and WebP at 0.5×–4×, copy to clipboard, burst capture as a .zip, and seamless-loop video.
- 20 built-in looks, saved looks with import and export, share links, undo/redo and Surprise me.
- Settings search (`/`), which also lists settings hidden by the current look and the change that reveals them.
- Performance modes (Auto, Eco, Balanced, Max) with dynamic resolution.

[2.0.0]: https://github.com/AR13X3/halation/releases/tag/v2.0.0
[1.4.0]: https://github.com/AR13X3/halation/releases/tag/v1.4.0
[1.3.0]: https://github.com/AR13X3/halation/releases/tag/v1.3.0
[1.2.0]: https://github.com/AR13X3/halation/releases/tag/v1.2.0
[1.1.0]: https://github.com/AR13X3/halation/releases/tag/v1.1.0
[1.0.0]: https://github.com/AR13X3/halation/releases/tag/v1.0.0
