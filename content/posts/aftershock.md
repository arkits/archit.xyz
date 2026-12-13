+++
title = "Why Aftershock Looks So Good"
date = "2026-12-13"
thumbnail = "/img/aftershock/hero.jpg"
author = "Archit"
description = "Taking apart Aftershock, a destructible-city browser game built with GPT-6.3 on Spawn. A city stored as half a million boxes, a material table with real densities, dust that has somewhere to go, lighting that rebuilds itself as buildings fall, and 1,062 pushes in four days."
tags = ["aftershock", "webgpu", "rendering", "physics", "reverse-engineering", "ai-agents"]
+++

Right after I published my [Afterlight teardown](/posts/afterlight/), a few readers sent over [Aftershock](https://www.spawn.co/@mattshumer/aftershock), Matt Shumer's destructible-city game on Spawn, also built with GPT-6.3. It drops you onto a sunny city block with a grapple hook and a rocket launcher and lets you level every building in sight inside a plain browser tab. Player comments on the page all sound roughly the same: *"best destructible environments I've ever seen! And its a spawn game?!"*

{{< figure src="/img/aftershock/hero.jpg" class="wide" alt="A sunny city street. A cream stone hotel with a red vertical HOTEL sign, a white office tower behind it, yellow taxis, traffic lights, trees and an elevated walkway. A crew member in an orange vest and yellow helmet stands in the foreground. Subtitle: In, out... and nobody notices a thing." caption="A frame from the game's trailer, captured directly in-engine. Everything visible in this shot can be blown apart." >}}

Technically, Aftershock is the polar opposite of Afterlight. Afterlight could afford to path-trace one static building offline and hide real-time edges behind a gritty bodycam lens because nothing in the building ever moved. Aftershock cannot pre-bake anything: ten seconds into a round, the player is going to blow the facade off the hotel and bring the upper floors crashing into the street. Whatever makes its lighting and materials look convincing has to survive the entire building falling down in real time.

To see how it works, I played a solo demolition round in Chrome and inspected what the client downloads. While I can't see the original prompts or agent transcript (Spawn credits the game to Matt *"in conversation with Savi"*, Spawn's coding agent), the client serves its JavaScript modules individually, unminified, under their original source filenames. Pulling down the client module tree gave me roughly 370 files totaling 64,000 lines of readable code, along with the subset of WGSL shaders loaded up front.

## Jumping into a live round

{{< figure src="/img/aftershock/live.jpg" class="wide" alt="First-person view on the Meridian map. A rocket launcher in the foreground, a red brick building with a tall black-framed window that reflects clouds and the building across the street, a white apartment block with balconies on the left, an elevated train viaduct, a LUNA rooftop sign, a BISTRO awning and a white car whose bodywork is visibly stepped." caption="Captured live in Chrome at 50 fps. Notice the true across-the-street reflection in the tall window on the right, and the stepped, brick-like silhouette of the white car on the left." >}}

On startup, the live client logs `{"seq":1062}`, matching the *"1,062 versions over 4 days"* counter on the Spawn store page (which also notes 400 player-facing updates since launch, most recently a Miami map containing *"67 furnished buildings"*).

Walking down the street, three visual details jump out right away:

- Storefront windows show genuine reflections of the buildings and clouds directly across the street.
- Look closely at the parked white car on the left and you realize it isn't a smooth triangle mesh at all; its fenders are stepped like fine LEGO bricks.
- Whenever masonry collapses, thick plumes of brown dust billow down the avenue and hang in the air instead of vanishing a second later.

## The entire city is a list of 16-byte boxes

That stepped car fender gives away the core architectural bet of the engine: there are no traditional polygon building meshes anywhere in Aftershock. Every wall, girder, staircase, vehicle, and street sign in the city is represented as an axis-aligned box packed into just four 32-bit integers (16 bytes). You can read the exact bit layout straight out of the WGSL unpacking helper:

```wgsl
fn gridEnds(pair:vec3u)->mat2x3f{
 if(pair.y<1073741824u){
  let lo=vec3f(pair&vec3u(524287u,131071u,524287u))-vec3f(262144.,65536.,262144.);
  let hi=lo+(vec3f(pair>>vec3u(19u,17u,19u))+1.);
  return mat2x3f(lo*.0015625,hi*.0015625);
 }
 ...
```

Across the first three 32-bit words (`x`, `y`, `z`), the low bits store the box's minimum corner and the high bits store its span in increments of `1/640` of a meter (roughly `1.6 mm`, since `1 / 640 = 0.0015625`). The fourth 32-bit word packs a 7-bit material ID alongside a 13-bit rigid-body index (`0` while the box is still anchored to the standing city, or a non-zero body handle once broken loose).

{{< figure src="/img/aftershock/boxes.svg" class="wide" alt="Diagram. Left: a brick facade with nine windows and a stepped hole cut out of it, with an orange grid over the hole and a few loose pieces flying off. Right: one box is 16 bytes, x, y and z words holding minimum and size, and a flags word holding body and material. Budgets: 393,216 standing boxes, 524,288 loose debris at start, 3,801,088 maximum, 131,072 glass panes, 81,920 tree canopy rows." >}}

Checking `spans.js` shows the scale of those buffers: a map reserves room for `393,216` standing boxes and `524,288` initial debris boxes, expandable up to `3,801,088` loose pieces mid-match. Crucially, explosion cuts aren't allowed to slice boxes at arbitrary floating-point coordinates; every fracture snaps cleanly to a coarser cut grid of `1/80` of a meter (`1.25 cm`). Several comments in the geometry code obsess over keeping shared integer edges bit-exact across adjacent faces:

> Adjacent faces must share the exact endpoint. Reconstructing hi as lo + (hi - lo) can round a shared edge differently on each side.

> Gauge is measured across Z. Snap back to the cut grid so the two differently oriented faces use identical bits at the weld.

Snapping everything to integer multiples of `1.25 cm` solves two classic headaches at once. Visually, neighboring boxes derive their shared seam from the exact same integer coordinate, so floating-point rounding never opens shimmering hairline cracks of sky inside intact walls. Computationally, blowing a hole in a building requires zero arbitrary 3D mesh booleans or runtime re-triangulation. A rocket impact in `solid/runs.js` only needs four axis-aligned box operations (`split`, `subtract`, `weld`, and `merge`): subtract a quantized crater volume from any intersecting boxes, test connectivity, and hand newly detached box clusters over to the rigid-body solver. Even better, the simulation buffers (`cityFxSolids` and `cityFxLoose`) are the exact buffers the GPU renders from, with no secondary render mesh to synchronize.

Representing the world as boxes doesn't force everything to *look* blocky, either. At render time, the surface shader applies analytic deformations to intact elements: shearing tree branches along their centerlines, folding tank-car endcaps into rounded shoulders, tilting handrails to match stair pitch, and bending storefront trim onto smooth arcs:

> The uncut bronze cap above the revolving door consists of pressed strips. Project just their front endpoints onto the shared radius. A cut with a different span retains its exact broken edge.

That last detail is especially neat: smooth procedural curvature only applies while a structural span remains whole. The instant an explosion clips part of that bronze awning away, its span changes and the surviving stub automatically reverts to a jagged broken edge.

## Authoring architecture as metric `for` loops

Just like Afterlight, Aftershock builds its architecture in procedural JavaScript rather than importing `.gltf` models from Blender. Here is an excerpt from `solid/distance.js` (with Spawn's hot-reload instrumentation stripped out for readability) constructing a hotel facade and its illuminated vertical sign:

```js
function lodging(d, base, upper) {
  const x = base[3]/80, z = base[2]/80, bay = (base[3]-base[0])/(80*7);
  const u = x + 1.225, v = z + .4875;
  for (const y of [4.475, 8.775, 13.0625]) {
    d(x, y, v-.1, u-.6875, y+.175, v+.1, 29);      // cast iron
    d(x, y-.25, v-.175, x+.1, y, v+.175, 29);
  }
  d(u-.6875, 3.925, v-.1625, u+.6875, 13.925, v+.1625, 35);   // bottle-green board
  ...
  for (let j = 0; j < 5; j++)
    letters(enamel, 'HOTEL'[j], 0, 11.9875 - 1.8875*j, .1625, .2, 18);  // 18 = Bulb
```

Every call to `d(x0, y0, z0, x1, y1, z1, material)` emits a single physical box measured in meters, right down to individual glowing bulb boxes spelling out `H-O-T-E-L` via a tiny vector-glyph helper. Expressing buildings as metric code plays straight to a language model's strengths. (Most of the core Meridian map appears to stream down as a pre-compiled binary box pack once you join a room, so I can't tell whether every downtown block comes from scripts like this or a higher-level generator, though the skyline and harbor modules alone contain over a hundred procedural builders.)

## Physical materials with real densities and failure speeds

Opening `solid/matter.js` reveals a 64-entry material table where every material carries physical engineering properties: base albedo color, real-world density in `kg/m³`, structural resistance, impact failure speed, surface roughness, and flammability (enforced by a schema validator in `solid/conditions.js` that rejects community maps with densities outside `0.01` to `100,000`). A sample of rows shows how grounded the numbers are:

| Material | Density (kg/m³) | Resistance | Failure speed | Roughness | Flammable |
|---|---|---|---|---|---|
| Brick | 1,770 | 1.00 | 3.65 | 0.83 | |
| Reinforced concrete | 2,480 | 2.07 | 6.40 | 0.74 | |
| Steel | 7,850 | 2.65 | 10.10 | 0.38 | |
| Window glass | 2,470 | 0.16 | 1.10 | 0.041 | |
| Timber | 615 | 0.68 | 4.50 | 0.69 | yes |
| Plaster | 905 | 0.52 | 2.40 | 0.90 | |
| Taxi enamel | 3,100 | 1.46 | 6.40 | 0.28 | |
| Foliage | 24 | 0.21 | 1.20 | 0.74 | yes |

Surrounding those basics are entries for *Portland stone*, *Clinker*, *Buff brick*, *Oxidized steel*, *Bottle green*, *Neon*, and *Fluorescent*, paired with a contact-material table where rubber grips at `1.06`, glass slides at `0.26`, and collisions between dissimilar materials combine friction via `√(μa·μb)` under standard `9.81 m/s²` gravity.

Because `solid/motion.js` integrates rigid-body impulses through a proper 3D inertia tensor derived directly from `volume × density`, detached chunks automatically weigh what they ought to weigh. When the store page brags about dropping a *"1,281 kg safe"*, nobody had to hardcode `mass = 1281`: someone modeled a safe out of steel boxes and let the material table compute its weight.

Getting relative mass and roughness right from one shared table does enormous visual work during a collapse. Window glass shatters easily and skitters across asphalt, timber joists snap and bounce, and multi-ton reinforced-concrete floor slabs thud into the street and stay put, while the PBR shader reads the exact same roughness column so glossy yellow taxi doors catch sharp specular highlights next to chalky matte plaster.

{{< figure src="/img/aftershock/derail.jpg" class="wide" alt="A red freight locomotive and a black hopper car tumbling off an elevated railway viaduct into a street between brick buildings. Large square chunks of the viaduct fall with them, a tank car is still up on the track, and a crew member stands in the dust below." caption="From the trailer: a freight train derailing off a smashed viaduct. Both the masonry chunks and the locomotive itself are built from cut-grid boxes." >}}

{{< figure src="/img/aftershock/office.jpg" class="wide" alt="A red car bursting out through the glass and concrete of a modernist office building's first floor in a cloud of dust and sparks, with ceiling lights and an interior visible through the long window band above." caption="Every building has furnished interiors, partition walls, and lit ceiling fixtures because blowing open an exterior wall immediately exposes the rooms behind it." >}}

## Volumetric dust that respects city walls

One extra column in that 64-material table deserves its own section: **dust yield**. Shattering brittle plaster, stucco, or drywall emits a dust factor of `1.55`, whereas denser timber, oak, or asphalt emits just `0.19`.

{{< figure src="/img/aftershock/collapse.svg" class="wide" alt="Flow diagram. Impact splits and re-welds box runs on the 1.25 cm cut grid, giving loose bodies with mass from density times volume and pairwise friction, which become rubble: chips, spalls, clasts, gravel and scree. Below, dust: each material has a dust value, feeding up to 512 dust jets in a 128 by 48 by 96 air grid with the city's walls in it, which drifts and settles into a dust bed. Below that, three boxes: bounced light, shadows and reflections." >}}

Whenever boxes fracture, their dust yield spawns up to 512 directional dust jets (`solid/suspension.js`) injecting particulate density into a live `128 × 48 × 96` 3D fluid/advection grid (`air.js`). Critically, the standing city's solid boxes are rasterized into that same grid as `airWalls` obstacles, so a collapsing building doesn't just puff out generic spherical billboards that clip straight through neighboring walls. Instead, the dust cloud channels down open street canyons, curls around intact corners along an ambient wind field, and gradually precipitates onto the pavement as a persistent settled dust layer (with a companion grid tracking fire ash).

{{< figure src="/img/aftershock/dust.jpg" class="wide" alt="Two frames. Left: an aerial view of a city block disappearing under a tall brown dust cloud, with towers, a harbour crane and a bridge behind it. Right: four crew members standing on a crosswalk as the dust cloud swallows the street behind them, a white office tower faint in the haze." caption="A full-block collapse from the trailer. The dust plume towers over the roofline and lingers down the street corridor." >}}

If you asked me what single effect makes Aftershock read like disaster footage rather than a sterile rigid-body sandbox, it is that lingering dust simulation. In most game destruction demos, blocks tumble to the ground and the air is crystal clear half a second later. Here, dropping a six-story building turns the entire street opaque, flattens direct sunlight into a murky brown haze, and takes tens of seconds to clear out, revealing piles of settled concrete boxes underneath:

{{< figure src="/img/aftershock/aftermath.jpg" class="wide" alt="Two frames. Left: the four crew members standing in a clear street, with a long pile of broken concrete, tilted slabs and crushed cars behind them where buildings used to be. Right: a first-person view with a glowing green weapon over a field of grey concrete rubble, shattered slabs and twisted rebar beside a brick house." caption="Once the air clears: trailer shot on the left, player-captured round clip on the right. Every piece of rubble on the street is an ordinary box body that came to rest." >}}

## Real-time global illumination that rebuilds as walls fall

Because Aftershock cannot rely on static lightmaps, it computes coarse global illumination, partitioned shadow cascades, and true planar reflections dynamically on WebGPU, amortizing the cost across frames so blowing open a wall immediately floods a dark interior room with daylight.

Whoever wrote the render graph gave every pass a plain-English debug label, making the frame pipeline refreshingly easy to trace:

{{< figure src="/img/aftershock/frame.svg" class="wide" alt="Diagram of a frame. Sun: what stands in the sun, what moves in the sun, broken stone in the sun, crowns in the sun, sunlight across the skyline. Bounce: voxelise light blockers, light emitting surfaces, diffuse interreflection. Mirrors: road reflections, glass across the avenue, glass across the street. Air: air passing through the crowns, dust and ash grid. Then scene in rg11b10ufloat with depth32float, tone with exposure metering, exposure and bloom, and out: final picture, smooth edges, onto the screen." >}}

- **Staged voxel bounce lighting (`indirect.js`).** The engine voxelizes the current box world into a `128 × 48 × 128` occlusion grid (*"Voxelise light blockers"*, scaled down to height `32` on mobile), injects direct sun hits plus emissive materials (*"Light emitting surfaces"*, driven by neon signs, bulbs, and office ceiling tubes), and propagates bounce light (*"Diffuse interreflection"*). Rather than stalling a single frame, propagation steps incrementally across frames whenever structural geometry changes. (For mobile GPUs and secondary mirror views, it swaps in a zero-texture fallback documented as: *"Analytic trilight hemisphere + warm indirect bounce keeps shaded faces sculpted instead of flat grey, with zero extra texture fetches."*)
- **Change-partitioned shadow maps (`sunMaps.js`).** Rather than re-rendering three million boxes into one monolithic shadow cascade on every tick, shadow maps are split by update frequency: static standing structures, moving rigid bodies, *"broken stone"* debris, players, tree canopies (each with near and far splits), and a distant skyline map. Standing buildings only re-render their shadow map on frames where a blast actually cuts the static grid, while falling rubble updates every frame in its own lightweight pass.
- **True planar street reflections (`reflection.js`).** This pass explains the crisp window reflections in my Chrome screenshot. The engine scans visible glass panes by surface area and normal orientation, selects the dominant facade planes facing each side of the street, and renders mirrored scene views at 46% screen resolution into dedicated *"Glass across the street"* and *"Glass across the avenue"* render targets (alongside planar reflection passes for wet road asphalt and standing water). Unlike static cubemaps, these reflect the live dynamic world: rocket the apartment building across the street, and you watch it crumble inside the hotel's lobby glass in real time.

{{< figure src="/img/aftershock/facade.jpg" class="wide" alt="Close view of a cream Portland-stone building with ornate cornices, green tile bands under the windows, curtains and warm lamps inside, and an art deco clock and bar display in one window." caption="Portland stone cornices, glazed tile bands, curtains, and warm interior lamps, built out in 3D because any window or wall can become a doorway." >}}

Compared to Afterlight's elaborate camcorder simulation, Aftershock's final compositing pass is straightforward WebGPU: an `rg11b10ufloat` linear HDR buffer feeds auto-exposure metering, a four-octave bloom pyramid, edge anti-aliasing, and clean tone-mapped output.

## Material-driven color over generic tiling textures

{{< figure src="/img/aftershock/textures.jpg" class="wide" alt="Four texture sheets. A red brick texture beside its purple-blue normal map. An atlas of eight tiling surfaces: cracked concrete, smooth concrete, stained concrete, rough render, rusted metal, weathered wood planks, gravel and scuffed stone. The matching normal-map atlas. A 4096 by 2048 sky panorama of scattered clouds over a flat horizon with a line of trees." caption="Streamed material sheets compressed as ASTC KTX2 in 1536-pixel tiles, paired with a 4096×2048 sky panorama." >}}

Unlike Afterlight's bespoke historical posters and ledgers, Aftershock streams a compact library of general-purpose tiling surface sheets (brick, rough render, cracked concrete, rusted steel, timber planks, gravel) with matching normal maps, a sky panorama, and crew face sheets, while using image-model artwork strictly for 2D menu backdrops and map-selection cards:

{{< figure src="/img/aftershock/menu.jpg" class="wide" alt="The Aftershock main menu. A metallic AFTERSHOCK logo, Demolition and Zombies tabs, map cards for Meridian, Riptide, Capsize and Miami, a big orange Play multiplayer button, and a painted background of a hotel tearing apart in a cloud of dust." caption="The main menu. Unusually for key art showing a hotel tearing apart in a cloud of dust, the in-game simulation actually delivers what the painting promises." >}}

Keeping textures generic works because architectural richness comes from 1.25 cm geometric relief and the 64-entry material palette rather than painted decals. A red brick wall isn't red because of a UV-unwrapped facade texture; it is red because Material #7 specifies base color `0x954f39`, with a tiling mortar normal map modulating the surface. When a rocket shears that wall open at an odd angle, the newly exposed interior cross-section is automatically brick-colored all the way through instead of exposing hollow, untextured polygons.

## Shipping 1,062 live versions in four days

Pushing 1,062 versions across four days works out to **one deployment every five and a half minutes, 24 hours a day**. Sustaining that cadence only makes sense once you read Spawn's platform documentation at `spawn.co/llms.txt`, which describes a tight live-world feedback loop built specifically for autonomous agents:

{{< figure src="/img/aftershock/loop.svg" class="wide" alt="Loop diagram. Ask, for example make palm trees fall with crowns intact. Edit and push: the agent edits the tree and runs git push to main. Verdicts: a fault names the file and the line. Live: every open room, no reload, seconds. Look: console.log from the live page, read-only JavaScript run inside the room, player reviews and recorded clips. Back to Ask." >}}

On Spawn, every game is a git repository where `git push origin main` *"reaches every room open on main with no build and no deploy, and every open page takes it with no reload"*. Within seconds, the push returns runtime verdicts where any fault names the exact file and line number. From there, the agent can tail `console.log` output from active rooms, `POST` read-only inspection expressions straight into a running world (such as `return api.query({tags:["enemy"]}).length`), and read player feedback alongside short gameplay clips recorded directly on the store page.

Inspecting the unminified client modules shows the compiler machinery that makes hot-swapping code into a live multiplayer match without reloading safe:

- **Execution fuel counters.** Every compiled function begins with `--__.n>0||__.c()` and every loop decrements the same fuel counter, allowing the runtime to trap an accidental infinite loop before it locks up 700 players' browser tabs.
- **State journaling (`__.S` and `__.J`).** Module-level state registers against explicit journal paths so newly pushed module versions can inherit live world state seamlessly mid-round.
- **Fine-grained named chunks.** Logic is sliced into tiny addressable exports (`standingLimit`, `choosePanes`, `shader`) so a five-minute tweak only hot-patches the specific function or shader stage that changed.

You can feel that five-minute loop in the public changelog, which reads like rapid-fire player wishes rather than grand engine milestones: *"Palm trees now fall with their crowns intact when hit."*, *"Causeways and piers can be broken apart."*, *"Shooting its glass sends the water crashing down onto the street."* Just like Afterlight, the inline code comments read like notes written by someone staring straight at rendered frames and swatting visual edge cases one by one:

> A view along the tracks sees both halves at once. Choosing one by the box centre exposes a stack of interior discs on the far side.

> A view from under the street looks up past it. Ground it would see only from beneath hides the city, so it stands in no such view.

{{< figure src="/img/aftershock/aerial.jpg" class="wide" alt="Steep aerial view looking down on a city block reduced to a field of rubble and broken roofs beside a harbour, with intact towers and an elevated railway around it." caption="Near the end of a multiplayer demolition round, captured from a player clip." >}}

## So why does it look so good?

Ranked roughly by how much heavy lifting each choice does:

1. **One unified data structure for the entire world.** Standing architecture, flying rubble, rigid-body mass, GI occlusion voxels, shadow casters, and dust-blocking walls all read from the exact same 16-byte box list. Destruction can never desync render meshes from collision geometry because there is only one representation.
2. **Grounded physical material tables.** Real densities (`kg/m³`), pairwise friction coefficients, roughness values, and failure thresholds make glass, timber, and multi-ton concrete slabs fall with believable weight while coloring broken cross-sections naturally.
3. **Advected street-canyon dust.** Routing material-dependent dust jets through a 3D airflow grid blocked by building walls turns rigid-body impacts into cinematic collapses.
4. **Incremental real-time lighting.** Time-sliced voxel bounce light, frequency-split shadow maps, and live across-the-street planar window reflections trade static perfection for lighting that adapts gracefully as walls disappear.
5. **Bit-exact fracture coordinates.** Snapping every cut to an integer `1.25 cm` grid eliminates mesh booleans and prevents floating-point light leaks along shared seams.
6. **A five-minute live-world feedback loop.** Instant no-reload pushes into active rooms, line-accurate fault reporting, and live room queries let an agent polish a thousand small visual details in the open while hundreds of people play.

None of the underlying graphics primitives are brand-new inventions; box-based destruction, light-propagation volumes, and planar reflections have powered games like *Teardown* and *Red Faction* for years. What feels genuinely new is watching an autonomous agent assemble and iterate on all of them in public, pushing a new build every five minutes while 700 players actively blow up the city.

If I stole one idea from Aftershock for a future engine, it would be that `1.25 cm` integer cut grid: decide on day one that every breakable surface snaps to integer coordinates, and an entire category of boolean-mesh and seam-cracking bugs vanishes before you write your first shader.
