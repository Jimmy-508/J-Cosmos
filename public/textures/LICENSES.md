# Astronomical Texture Sources & Licenses — J-Cosmos V1.0

All external astronomical surface and sky textures bundled in `public/textures/` are sourced from legally licensed open collections with full attribution preserved below.

## Solar System Scope Textures (INOVE)
- **Source**: https://www.solarsystemscope.com/textures/
- **License**: Creative Commons Attribution 4.0 International (CC BY 4.0) — https://creativecommons.org/licenses/by/4.0/
- **Derived Data Origin**: Based on NASA elevation, imagery, and mission data (Visible Earth Blue Marble, Black Marble, LRO, Messenger, Magellan, Mars Global Surveyor, Cassini, Voyager), artistically processed and color-calibrated by Solar System Scope / INOVE.
- **Included Assets**:
  - `2k_earth_daymap.jpg`, `8k_earth_daymap.jpg` (Earth daylight albedo)
  - `2k_earth_nightmap.jpg`, `8k_earth_nightmap.jpg` (Earth nighttime city lights)
  - `2k_earth_clouds.jpg`, `8k_earth_clouds.jpg` (Earth cloud cover)
  - `2k_moon.jpg`, `8k_moon.jpg` (Lunar surface map)
  - `2k_sun.jpg` (Solar photosphere base texture, augmented with procedural GLSL plasma granulation)
  - `2k_mercury.jpg` (Mercury surface map)
  - `2k_venus_surface.jpg`, `2k_venus_atmosphere.jpg` (Venus surface and cloud atmosphere)
  - `2k_mars.jpg` (Mars surface map)
  - `2k_jupiter.jpg` (Jupiter cloud bands & Great Red Spot)
  - `2k_saturn.jpg`, `2k_saturn_ring_alpha.png` (Saturn atmosphere & ring system alpha/albedo)
  - `2k_uranus.jpg` (Uranus atmosphere)
  - `2k_neptune.jpg` (Neptune atmosphere)
  - `2k_stars_milky_way.jpg`, `8k_stars_milky_way.jpg` (Milky Way panoramic starfield)

## Procedural / Original Shaders & Synthesized Maps (J-Cosmos)
- **Galilean Moons** (Io, Europa, Ganymede, Callisto): Original high-resolution procedural PBR maps generated client-side in `src/engine/assets/ProceduralTextures.ts` inspired by NASA/JPL Galileo and Voyager public-domain observations.
- **Earth Aurora Borealis / Australis, Rayleigh-Mie Atmospheric Scattering, Solar Corona, Asteroid Belt, and Parallax Starfield**: Original real-time GLSL shaders authored for J-Cosmos V1.0.
