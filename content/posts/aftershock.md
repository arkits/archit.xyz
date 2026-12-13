+++
title = "Why Aftershock Looks So Good"
date = "2026-12-13"
thumbnail = "/img/aftershock/hero.jpg"
author = "Archit"
description = "Taking apart Aftershock, a destructible-city browser game built with GPT-6.3 on Spawn. A city stored as half a million boxes, a material table with real densities, dust that has somewhere to go, lighting that rebuilds itself as buildings fall, and 1,062 pushes in four days."
tags = ["aftershock", "webgpu", "rendering", "physics", "reverse-engineering", "ai-agents"]
+++

After the [Afterlight post](/posts/afterlight/) a few people sent me [Aftershock](https://www.spawn.co/@mattshumer/aftershock), Matt Shumer's game on Spawn, built with GPT-6.3. You get a rocket launcher, a grapple and a city block, and you knock the block down. It runs in a browser tab. Reviewers keep writing things like "best destructible environments I've ever seen! And its a spawn game?!"

{{< figure src="/img/aftershock/hero.jpg" class="wide" alt="A sunny city street. A cream stone hotel with a red vertical HOTEL sign, a white office tower behind it, yellow taxis, traffic lights, trees and an elevated walkway. A crew member in an orange vest and yellow helmet stands in the foreground. Subtitle: In, out... and nobody notices a thing." caption="A frame from the game's trailer, which looks like it was captured in the game itself. Everything in it can be broken." >}}

It's a different kind of demo from Afterlight. Afterlight was one building, lit offline and filmed through a fake bodycam. Aftershock can't bake anything because the player is about to blow the building up. Whatever makes it look good has to survive the building falling over.

Here's what I looked at. The game page carries the trailer and player-recorded clips. I played a solo round in a browser. The game's code modules are served one by one, unminified, with their original file names, so I downloaded the ones the client loads, about 370 modules and 64,000 lines once unpacked. The shaders mostly arrive later, inside the running world, so I only have some of them. I didn't see the prompts or the agent's transcript. Spawn's page credits the game to Matt "in conversation with Savi", Spawn's agent.

## Playing it

{{< figure src="/img/aftershock/live.jpg" class="wide" alt="First-person view on the Meridian map. A rocket launcher in the foreground, a red brick building with a tall black-framed window that reflects clouds and the building across the street, a white apartment block with balconies on the left, an elevated train viaduct, a LUNA rooftop sign, a BISTRO awning and a white car whose bodywork is visibly stepped." caption="My own screenshot, in Chrome at 50 fps. Look at the window reflection and at the white car, which you can see is built from small blocks." >}}

The live client reports `{"seq":1062}`, the 1,062nd version, which matches the "1,062 versions over 4 days" on the store page. Spawn counts 400 player-facing updates since release, the latest adding a Miami map with "67 furnished buildings".

Three things stood out once I was in. The windows reflect the street across from them. The car on the left isn't a smooth mesh, it's stepped like a model made from bricks. And when something breaks it leaves dust that hangs in the street for a long time.

## The city is a list of boxes

The car is the clue. There are no building meshes in Aftershock. The whole city is a list of axis-aligned boxes, and each box is four 32-bit words. The shader that unpacks them says so:

```wgsl
fn gridEnds(pair:vec3u)->mat2x3f{
 if(pair.y<1073741824u){
  let lo=vec3f(pair&vec3u(524287u,131071u,524287u))-vec3f(262144.,65536.,262144.);
  let hi=lo+(vec3f(pair>>vec3u(19u,17u,19u))+1.);
  return mat2x3f(lo*.0015625,hi*.0015625);
 }
 ...
```

The low bits of each word are the box's minimum corner and the high bits are its size, in units of 1/640 m, about 1.6 mm. The fourth word holds a material number in 7 bits and, in 13 more, the index of the moving body the box belongs to. Zero means it's still standing.

{{< figure src="/img/aftershock/boxes.svg" class="wide" alt="Diagram. Left: a brick facade with nine windows and a stepped hole cut out of it, with an orange grid over the hole and a few loose pieces flying off. Right: one box is 16 bytes, x, y and z words holding minimum and size, and a flags word holding body and material. Budgets: 393,216 standing boxes, 524,288 loose debris at start, 3,801,088 maximum, 131,072 glass panes, 81,920 tree canopy rows." >}}

`spans.js` gives the budgets: 393,216 standing boxes and 524,288 loose ones to start with, growing to 3,801,088. Cuts don't happen at arbitrary positions, they snap to a coarser grid of 1/80 m, 1.25 cm. The comments are about keeping that grid exact:

> Adjacent faces must share the exact endpoint. Reconstructing hi as lo + (hi - lo) can round a shared edge differently on each side.

> Gauge is measured across Z. Snap back to the cut grid so the two differently oriented faces use identical bits at the weld.

That's why breaking something doesn't open cracks of light between faces. Two neighbouring boxes compute their shared edge from the same integer, so they land on the same float.

It also explains why the game can afford real destruction. A box is easy to split. `solid/runs.js` has `split`, `subtract`, `weld` and `merge`, and that's all a hit has to do: take the boxes in the blast, subtract a crater on the cut grid, and hand the pieces that no longer touch anything to the physics. No mesh boolean, no re-triangulation. The data the simulation writes, `cityFxSolids` and `cityFxLoose`, is the same data the GPU reads.

Boxes don't have to look boxy, though. The face shader shears tree branches along their centreline, folds the faces of a tank car's end into curved shoulders, tilts stair rails to the pitch of the tread, and projects the strips of a bronze cap onto a radius:

> The uncut bronze cap above the revolving door consists of pressed strips. Project just their front endpoints onto the shared radius. A cut with a different span retains its exact broken edge.

The last sentence is the part I like. The curve is only applied while the piece is intact. Once you cut it, the broken edge keeps its exact cut shape.

## Buildings are written as code

Where does the box list come from? From functions like this one in `solid/distance.js`, with the engine's instrumentation stripped out:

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

`d(x0, y0, z0, x1, y1, z1, material)` emits one box, in metres. The sign letters are boxes too, spelled out by a small glyph kit. Like Afterlight, writing a building as loops in metres is something a language model can do and check. It can't push vertices around in Blender.

Most of the Meridian city wasn't in the modules I could fetch. It looks like it arrives as a binary pack once you join a room. So I can't say how much was hand-written like this and how much was generated. The skyline and harbour modules alone have over a hundred of these calls.

## Every box has a material, and the materials are physical

`solid/matter.js` opens with a table of 64 materials. Each row has a name, a colour, a density in kg/m³, a resistance, a failure speed, a roughness and a fuel flag. A validator in `solid/conditions.js` names the fields and refuses a community map that sets density outside 0.01 to 100,000. A few rows:

| Material | Density kg/m³ | Resistance | Failure speed | Roughness | Burns |
|---|---|---|---|---|---|
| Brick | 1770 | 1.00 | 3.65 | 0.83 | |
| Reinforced concrete | 2480 | 2.07 | 6.40 | 0.74 | |
| Steel | 7850 | 2.65 | 10.1 | 0.38 | |
| Window glass | 2470 | 0.16 | 1.10 | 0.041 | |
| Timber | 615 | 0.68 | 4.50 | 0.69 | yes |
| Plaster | 905 | 0.52 | 2.40 | 0.90 | |
| Taxi enamel | 3100 | 1.46 | 6.40 | 0.28 | |
| Foliage | 24 | 0.21 | 1.20 | 0.74 | yes |

There are rows for "Portland stone", "Clinker", "Buff brick", "Oxidized steel", "Bottle green", "Neon" and "Fluorescent". A separate table gives friction and bounce. Rubber grips at 1.06, glass at 0.26, and a contact between two materials uses √(μa·μb) for friction and a weighted blend for bounce. Gravity is 9.81.

So a falling piece can weigh what it should. `solid/motion.js` applies impulses through a proper inertia tensor, and the density column is what gives a body its mass. I'd guess that's where the store page's "1,281 kg safe" comes from. Someone wrote a safe out of steel boxes and the table told them what it weighed.

Mass is a big part of why the destruction reads as real. Glass shatters and skitters, timber snaps and bounces, concrete slabs land and stay put. The renderer uses the same roughness column, so wet asphalt and taxi enamel catch light differently from plaster.

{{< figure src="/img/aftershock/derail.jpg" class="wide" alt="A red freight locomotive and a black hopper car tumbling off an elevated railway viaduct into a street between brick buildings. Large square chunks of the viaduct fall with them, a tank car is still up on the track, and a crew member stands in the dust below." caption="From the trailer. Look at the chunks breaking off the viaduct. They are cut-grid boxes, and so is the train." >}}

{{< figure src="/img/aftershock/office.jpg" class="wide" alt="A red car bursting out through the glass and concrete of a modernist office building's first floor in a cloud of dust and sparks, with ceiling lights and an interior visible through the long window band above." caption="Also from the trailer. The building has an interior, with ceiling lights and partitions, because the player is going to see inside it." >}}

## Dust has somewhere to go

The other column in the material table is dust. Plaster, stucco and drywall give off 1.55, timber, oak and asphalt 0.19. When a box breaks, its material decides how much fine dust it releases.

{{< figure src="/img/aftershock/collapse.svg" class="wide" alt="Flow diagram. Impact splits and re-welds box runs on the 1.25 cm cut grid, giving loose bodies with mass from density times volume and pairwise friction, which become rubble: chips, spalls, clasts, gravel and scree. Below, dust: each material has a dust value, feeding up to 512 dust jets in a 128 by 48 by 96 air grid with the city's walls in it, which drifts and settles into a dust bed. Below that, three boxes: bounced light, shadows and reflections." >}}

That dust becomes one of up to 512 "jets" (`solid/suspension.js`) feeding an air simulation in `air.js`. The air is a 128×48×96 grid, and the city's walls are written into it as `airWalls`, so a cloud can't pass through a building. It goes around. It follows a breeze field, and over time it settles into a dust bed on the ground. There's a separate buffer for ash.

{{< figure src="/img/aftershock/dust.jpg" class="wide" alt="Two frames. Left: an aerial view of a city block disappearing under a tall brown dust cloud, with towers, a harbour crane and a bridge behind it. Right: four crew members standing on a crosswalk as the dust cloud swallows the street behind them, a white office tower faint in the haze." caption="The trailer's collapse. The cloud is taller than the buildings it came from, and it stays." >}}

This is the thing I'd point at if someone asked why it looks like a film and not a physics demo. Most destruction demos have debris and nothing else, and the scene looks clean a second later. Here the air goes opaque, the light goes flat and brown, and it takes a while to clear. It sells the weight more than the debris does.

{{< figure src="/img/aftershock/aftermath.jpg" class="wide" alt="Two frames. Left: the four crew members standing in a clear street, with a long pile of broken concrete, tilted slabs and crushed cars behind them where buildings used to be. Right: a first-person view with a glowing green weapon over a field of grey concrete rubble, shattered slabs and twisted rebar beside a brick house." caption="Afterwards. Left, the trailer. Right, a clip a player recorded in a round. The rubble is the same boxes, settled." >}}

## Lighting that rebuilds itself

Afterlight looked good because its light was baked. Aftershock can't bake, because the geometry changes every frame you're shooting. So it does the expensive lighting at runtime, at low resolution, and updates it in stages.

The pass names are written in plain English, which made this easy to follow:

{{< figure src="/img/aftershock/frame.svg" class="wide" alt="Diagram of a frame. Sun: what stands in the sun, what moves in the sun, broken stone in the sun, crowns in the sun, sunlight across the skyline. Bounce: voxelise light blockers, light emitting surfaces, diffuse interreflection. Mirrors: road reflections, glass across the avenue, glass across the street. Air: air passing through the crowns, dust and ash grid. Then scene in rg11b10ufloat with depth32float, tone with exposure metering, exposure and bloom, and out: final picture, smooth edges, onto the screen." >}}

**Bounced light.** `indirect.js` voxelises the city into a 128×48×128 grid ("Voxelise light blockers"), injects light from emissive surfaces ("Light emitting surfaces"; the table has neon, bulbs and fluorescent tubes), and spreads it ("Diffuse interreflection"). On a phone the grid drops to 32 high. It runs in stages, not all in one frame, and it re-runs when the city changes. That's how a hole in a wall lets light into a room that was dark a second ago. For the plain look used on mobile and in mirrors there's a cheaper fallback, and its comment says what it's for:

> Analytic trilight hemisphere + warm indirect bounce keeps shaded faces sculpted instead of flat grey, with zero extra texture fetches.

**Shadows.** `sunMaps.js` keeps separate shadow maps for what's standing, what's moving, "broken stone", characters and tree crowns, each near and far, plus one for the skyline. Splitting them by what changes means, presumably, that the standing city's map only has to redraw when something is cut, while the debris map keeps up with the debris.

**Reflections.** This is what made my screenshot. `reflection.js` scans the glass panes and classifies the big ones by area and facing. It picks the best plane on each side of the street and re-renders the scene from a mirrored camera into "Glass across the street" and "Glass across the avenue" targets at 46% of screen size. There's another for the road and one for still pools of water. These are true reflections of what's across the street, not a cube map. If you knock the building opposite down, its reflection goes too.

{{< figure src="/img/aftershock/facade.jpg" class="wide" alt="Close view of a cream Portland-stone building with ornate cornices, green tile bands under the windows, curtains and warm lamps inside, and an art deco clock and bar display in one window." caption="A facade from the trailer. Stone, tile bands, curtains and lit lamps inside. The interiors are furnished because you'll be looking into them through a hole." >}}

The final image is plain by comparison. There's an HDR scene target in `rg11b10ufloat`, auto exposure that meters the image, a four-level bloom, then anti-aliasing and output. I didn't find a camera model like Afterlight's bodycam. It's all WebGPU with WGSL shaders, not WebGL.

## Textures

{{< figure src="/img/aftershock/textures.jpg" class="wide" alt="Four texture sheets. A red brick texture beside its purple-blue normal map. An atlas of eight tiling surfaces: cracked concrete, smooth concrete, stained concrete, rough render, rusted metal, weathered wood planks, gravel and scuffed stone. The matching normal-map atlas. A 4096 by 2048 sky panorama of scattered clouds over a flat horizon with a line of trees." caption="The big textures the client streams, served as ASTC KTX2 in 1536-pixel cells." >}}

These are fewer and more generic than Afterlight's. It's a set of tiling surfaces with normal maps, a sky panorama, fabrics and a sheet of crew faces. The surfaces look like photo-scanned material sets. I can't tell where they came from. The menu art is a different story. The collapsing hotel behind the main menu, the map cards and the Sweet Hollow featured map all look like image-model output.

{{< figure src="/img/aftershock/menu.jpg" class="wide" alt="The Aftershock main menu. A metallic AFTERSHOCK logo, Demolition and Zombies tabs, map cards for Meridian, Riptide, Capsize and Miami, a big orange Play multiplayer button, and a painted background of a hotel tearing apart in a cloud of dust." caption="The menu. The painted hotel in the background is a promise the game then keeps, which is unusual." >}}

The detail comes from the geometry and the material table, not from texture resolution. Brick is brick colour because material 7 says `0x954f39`, and the brick texture adds mortar lines on top. When the wall breaks, the pieces are still brick-coloured all the way through. A texture-driven game would show an untextured inside there.

## 1,062 versions in four days

That's about one version every five and a half minutes, around the clock. The interesting question is how an agent sustains that, and Spawn's agent docs at `spawn.co/llms.txt` lay out the loop:

{{< figure src="/img/aftershock/loop.svg" class="wide" alt="Loop diagram. Ask, for example make palm trees fall with crowns intact. Edit and push: the agent edits the tree and runs git push to main. Verdicts: a fault names the file and the line. Live: every open room, no reload, seconds. Look: console.log from the live page, read-only JavaScript run inside the room, player reviews and recorded clips. Back to Ask." >}}

The game is a git repository. A push to main "reaches every room open on main with no build and no deploy, and every open page takes it with no reload". The push comes back with verdicts, and a fault "names the file and the line". An agent can read the live page's console, and it can POST a script to run read-only inside a live room, e.g. `return api.query({tags:["enemy"]}).length`. Players leave reviews and short recorded clips, and the clips are on the game page.

The shipped code shows how Spawn makes "no reload" safe. Every function the compiler emits starts with a counter, `--__.n>0||__.c()`, and every loop counts iterations, so the engine can stop a runaway script. Every piece of module state is registered with a journal, the `__.S` and `__.J` paths, so it looks like a new version of a module can take over the old one's state. That's what lets a push land in a round that's in progress. The modules are also cut into named pieces, `standingLimit`, `choosePanes`, `shader`, probably so a change only has to replace the pieces that changed.

The changelog reads like a product, not like a tech demo. "Palm trees now fall with their crowns intact when hit." "Causeways and piers can be broken apart." "Shooting its glass sends the water crashing down onto the street." Each line is a small, testable behaviour. That size of change suits an agent working in a loop with a live room to look at.

The comments read the same way as Afterlight's. They name a visual bug and the fix:

> A view along the tracks sees both halves at once. Choosing one by the box centre exposes a stack of interior discs on the far side.

> A view from under the street looks up past it. Ground it would see only from beneath hides the city, so it stands in no such view.

Somebody stood on the tracks, looked down them, and saw interior discs that shouldn't be there. Somebody went under the street and lost the city. With a thousand pushes, those were probably found by looking at frames, which is the same thing I said about Afterlight.

{{< figure src="/img/aftershock/aerial.jpg" class="wide" alt="Steep aerial view looking down on a city block reduced to a field of rubble and broken roofs beside a harbour, with intact towers and an elevated railway around it." caption="A player's clip, near the end of a demolition round." >}}

## So why does it look so good?

In rough order of how much each matters:

1. **One representation for everything.** The city, the debris, the physics, the lighting voxels, the shadow casters and the air walls all come from one box list. Damage can't fall out of sync between systems because there's nothing to sync.
2. **Materials with real numbers.** Densities, friction pairs and failure speeds from a table. Things fall with the right weight, and the inside of a broken wall is the right colour.
3. **Dust.** A small air simulation with walls, fed by how dusty each material is. It turns a physics event into a scene.
4. **Lighting that can be wrong for a moment.** Low-resolution bounce light, split shadow maps and planar reflections, all rebuilt in stages. None of it is as good as Afterlight's bake, but it stays plausible while a building falls.
5. **Exactness where cracks would show.** Integer box corners on a 1.25 cm cut grid, with comments that care about which bits two faces share at a weld.
6. **A push every five minutes.** Hot reload into live rooms, faults that name a line, and a way to query a running game. The polish comes from a thousand small looks.

None of these techniques is new. Voxel destruction, box-based level geometry, light-propagation volumes and planar reflections have been in games for fifteen years. What's new is the speed of the loop, and the agent making the whole thing in the open, version by version, while more than 700 people are playing it.

If I were stealing one thing, it'd be the cut grid. Decide up front that everything breakable lives on integer coordinates, and a whole class of rendering bugs never happens.
