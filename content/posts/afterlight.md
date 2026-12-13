+++
title = "Why Afterlight Looks So Good"
date = "2026-12-13"
thumbnail = "/img/afterlight/hero.jpg"
author = "Archit"
description = "Taking apart Afterlight, a GPT-6.3 browser demo of an abandoned swimming pool, to see why it looks like a game and not like a WebGL demo. Baked light, geometry written as code, image-model textures, water optics and a fake bodycam."
tags = ["afterlight", "webgl", "three.js", "rendering", "reverse-engineering", "ai-agents"]
+++

Someone sent me [Afterlight](https://afterlight-piscine-des-ormes.openai.chatgpt.site/), a browser demo built by GPT-6.3 that lets you wander around the Piscine des Ormes, a fictionalized abandoned municipal swimming pool in France, at golden hour. Even running inside a plain Chrome tab, my immediate reaction was that it looked like a screenshot from a modern console game rather than a WebGL tech demo. My second reaction was to pop open DevTools and find out how it pulled that off.

{{< figure src="/img/afterlight/hero.jpg" class="wide" alt="The main pool hall at golden hour. Sun pours through tall arched windows, light shafts cross the room, the drained pool is full of debris and puddles, and bunting hangs from the iron roof. The frame has a dark rounded border like a small camera lens." caption="The first frame you see. This is a live render in Chrome, not the trailer image." >}}

It isn't just a single hero room, either. Opening the jump menu reveals a dozen distinct spaces across the complex, each with its own lighting setup, worn materials, and water behavior.

{{< figure src="/img/afterlight/mosaic.jpg" class="wide" alt="Twelve screenshots in a grid: a marble bath under a stained-glass ceiling, a sunny pool full of inflatables, an underwater view from a control room, a flooded theatre, an overgrown winter garden, a red-lit film archive, an observation gallery beside a tank, a children's paddling pool, a misty diving hall, a ticket foyer, a tiled shower room and a filter room corridor." caption="Bassin des Iris, Bassin n° 2, La Régie, Théâtre d'eau. Jardin d'hiver, Salle des films, Galerie vitrée, Pataugeoire. Le Plongeoir, Foyer des Naïades, Douches, Filtration." >}}

I don't have access to the prompts or the agent's build transcript, only what shipped to the browser: roughly 2.2 MB of JavaScript split across ten chunks, 112 texture and lighting files, and three JSON manifests. That turned out to be more than enough. Whoever packaged the build left roughly 460 lines of comments intact inside the GLSL shaders, and those comments explain almost every trick in the renderer.

The short answer is that Afterlight looks good because it is built the way a game studio builds an actual level, and then filmed through a simulated cheap bodycam. Both halves are worth unpacking.

## What's in the bundle

Under the hood, the renderer runs on [three.js](https://threejs.org) and WebGL 2 with a thick layer of custom GLSL shaders on top. As soon as the scene finishes initializing, it prints a summary of what it just built to the browser console:

```
Afterlight ready {shell: 89338, basin: 54986, roof: 139786, gallery: 190986, services: 114682}
{draws: 981, triangles: 7955446, textures: 257, resolution: [1600, 900]}
```

Despite pushing nearly eight million triangles across 981 draw calls, there isn't a single `.gltf`, `.obj`, or binary mesh file anywhere on the server. There are no audio files, either. Almost all of the ~110 MB network payload goes to two kinds of images: surface textures and precomputed offline lighting.

{{< figure src="/img/afterlight/pipeline.svg" class="wide" alt="Diagram. Offline: geometry written as code, images from an image model, and npm run bake, a path tracer with 768 to 2048 samples and 5 to 7 bounces that outputs a lightmap atlas, a probe volume, specular probes and contact factors. Every frame in the browser: surfaces, water, air, reflections and a bodycam camera, presented through WebGPU in HDR or WebGL in SDR." >}}

## The light is baked

The single biggest reason Afterlight looks grounded is that its indirect lighting was path-traced offline and shipped to the browser as textures. Inspecting `light/charts.json` reveals the bake parameters for the main pool hall:

```json
{"width":4096,"height":1140,"samples":768,"bounces":5,
 "signature":"0faa9083ecd616ed", "charts":[ ...2054 entries... ]}
```

That manifest maps 2,054 unwrapped surface patches into a 4096×1140 lightmap atlas, path-traced at 768 samples per texel across five bounces of indirect light. The two adjacent wings use an even heavier vertex-baked pass (2048 samples and seven bounces across 2.1 million and 4.1 million vertices). Looking at the main hall's irradiance atlas makes the architecture clear:

{{< figure src="/img/afterlight/irradiance.jpg" class="wide" alt="A dark texture atlas packed with thousands of rectangles of soft brownish and bluish light, each a flattened wall, floor or ceiling section of the building." caption="light/irradiance.webp. Every wall, floor and soffit in the hall, unwrapped and lit. The top half is light, the bottom half stores how the light changes across the surface." >}}

That lower half of the image is a particularly smart touch. Standard flat lightmaps tend to wash out normal-mapped details like tile grout and plaster cracks because every pixel inside a texel receives uniform ambient light from no particular direction. According to the shader comments, *"the two atlas alpha channels are a signed, local derivative of irradiance. Tilt bevels and cracks into the actual incoming light."* By storing the spatial gradient of the bounced light alongside its color, small normal-mapped crevices catch directional highlights from the real bounce direction.

Of course, small props and scattered debris added late in production don't belong in a static UV lightmap. Instead, they sample a 3D grid of light probes, where each probe stores an "ambient cube" of six directional light values. Glossy reflections come from a separate atlas of parallax-corrected octahedral environment probes, pre-filtered row by row for increasing surface roughness:

{{< figure src="/img/afterlight/specular.jpg" width="420" alt="A tall atlas of small diamond-shaped panoramas, each a view of the hall's roof and windows from one point, repeated at decreasing sizes and blurriness." caption="light/specular.webp. Octahedral reflection probes. Each row down is blurrier, for rougher surfaces." >}}

Because the demo's settings menu lets you toggle individual rendering passes, I scripted its hidden QA mode (more on that shortly) to capture the exact same camera pose four times, turning on one major layer at a time:

{{< figure src="/img/afterlight/ablation.jpg" class="wide" alt="Four versions of the same view. 1: harsh sun with pitch-black shadows. 2: light shafts and puddle reflections added, still black in the shade. 3: baked bounce light added, the roof, walls and mural become visible. 4: the bodycam lens added, with barrel distortion, darker corners, a cooler tint and a rounded frame." caption="Same camera, same frame. The bake does most of the work. The lens does the rest." >}}

Panel 1 is what most unbaked WebGL scenes look like: crisp direct sunlight surrounded by pitch-black shadows. Adding volumetric shafts and puddle reflections in Panel 2 helps the atmosphere, yet everything out of direct sun stays lost in the dark. Once baked bounce light turns on in Panel 3, warm sunlight reflected off the pool floor fills the iron rafters and reveals the dolphin mural on the far wall. Panel 4 adds the camera lens on top.

## Geometry is code

If there are no mesh files on the server, where do the eight million triangles come from? Every tile, ladder, iron railing, and deflated pool float is generated procedurally in JavaScript at page load. The modeling routines work directly in meters and add tiny seeded-random imperfections at every step. Here is a de-minified snippet that extrudes a chipped tile edge:

```js
for (let u = W - 0.037; u < x0; u += e(0.019, 0.046)) {
  const L = e(0.004, 0.011), n = e(-0.011, -0.003), m = e(-0.005, 0.009);
  const ring = [
    R(u, l + n, -0.024, 0.5),
    R(u, l + n, m - 0.003, 0.74),
    R(u, l + e(-0.003, 0.003), m, e(0.8, 1.06)),
    R(u, l + L, m - 0.004, 0.83),
    R(u, l + L, -0.024, 0.6),
  ];
  if (prev) for (let k = 1; k < ring.length; k++) mesh.quad(prev[k - 1], ring[k - 1], ring[k], prev[k], side);
  prev = ring;
}
```

Here `e(a, b)` draws from a deterministic PRNG. Every two to five centimeters along the tile border, the code places a new cross-section ring and jitters its vertices by a few millimeters. Nothing in the building is a clean geometric primitive, which goes a long way toward avoiding that sterile "programmer art" CG look. There are over 200 procedural builders like this in the main pool module alone, alongside dedicated modules for rubble, draped fabric, the Art Nouveau iris bath, and the service wing.

In hindsight, authoring architecture as code plays directly to an LLM's strengths. A language model can't sculpt bevels interactively in Blender, whereas it *can* write metric `for` loops all day and kick off an offline lightmap bake whenever the layout changes.

## Textures from an image model

While the geometry is pure code, the hundred-odd color textures almost certainly came from an image-generation model. Their dimensions are unconventional (`1254×1254`, `1536×1192`, `1774×887`), and the graphics are far too tailored to this exact fictional building to come from a stock asset library. Look closely at the signage and equipment atlases:

{{< figure src="/img/afterlight/atlases.jpg" class="wide" alt="Two texture atlases. Left: rusty enamel signs reading ACCUEIL, INFIRMERIE, DOUCHES, VESTIAIRES, LOCAL TECHNIQUE, BASSIN, CAISSE and FERMÉ, a 1994 price list, a Bains de Lyon diving poster, a handwritten April 1994 receipts ledger and a punk flyer for a concert at the former pool in November 1997. Right: filter tank labels, pressure gauges, brass maker's plates from Ateliers Marion & Fils dated 1934, a blueprint of the filter room, a maintenance log and a closure notice dated 2 May 1994." caption="art/graf-foyer.webp and art/filtration.webp. Packed like a game's decal sheets." >}}

Packed into those two sheets is an entire unspoken history for the building. Brass maker's plates date the filtration tanks to a Lyon workshop in 1934; a municipal notice closes the pool to the public on May 2, 1994, right after the handwritten receipts ledger cuts off in April; and a wheat-pasted punk flyer advertises a squatter benefit show held inside the drained hall in November 1997. The demo never calls attention to any of this in UI text, yet catching glimpses of it on walls and clipboards makes the space feel genuinely inhabited.

Base structural surfaces are generated the same way, packed into tileable material strips with companion normal maps:

{{< figure src="/img/afterlight/weather.jpg" width="400" alt="A tall atlas of wall surfaces: stained beige plaster, black mould with rust streaks, peeling paint over brick, cracked concrete and moss." caption="surface/weather.webp. Five stages of decay on one sheet." >}}

Crucially, the surface shader doesn't just slap those textures onto walls with repeating UVs. A custom stochastic tiling function blends samples across a triangular lattice so repetition patterns disappear (noting in a comment that *"in contrast to sampling fract(uv), derivatives stay continuous at a seam"*). On top of that base, the shader procedurally layers rust streaks beneath window sills and *"two generations of paint, with a surviving line above the glazed dado"*. Choosing urban decay as the setting was smart art direction: pristine modern walls betray every minor shading flaw, whereas peeling paint, grime, and water stains naturally hide texture seams.

## Water, and the optics around it

Roughly half the rooms revolve around water, and the water shaders contain the densest math in the codebase. Rather than leaning on cheap screen-space shortcuts, the model implemented proper physical optics: unpolarized Fresnel reflectance with total internal reflection, Snell's-law refraction, Henyey-Greenstein scattering for underwater sun shafts, and multi-band Beer-Lambert absorption with split red wavelengths *"so the short amber end of a tungsten spectrum remains visible through both windows"*.

{{< figure src="/img/afterlight/basin2.jpg" class="wide" alt="Bassin n° 2: a bright indoor pool full of beach balls, rings and an inflatable orca, with tree shadows and window bars across the tiled deck and a yellow water slide at the back." caption="Bassin n° 2. Window mullions refract at the waterline because the shadow lookup follows Snell's law." >}}

Even the caustics, those shifting ribbons of focused light dancing across the submerged tile, are physically derived. Most real-time demos fake caustics by scrolling two overlapping noise textures. Afterlight instead takes the actual animated wave mesh, refracts incoming sunlight through each triangle's surface normal, and projects the bent triangle onto the pool floor. A patch's brightness comes directly from energy conservation: the ratio of the triangle's area at the water surface to its projected area on the bottom, so light brightens wherever ripples focus rays together and dims where waves spread them apart.

{{< figure src="/img/afterlight/caustics.svg" class="wide" alt="Diagram: sunlight passes through coloured stained-glass cells, refracts through a wavy water surface, and converges into bright spots or spreads into dim patches on the pool floor. Notes: Snell refraction, Fresnel loss and Beer absorption per colour band; absolute Jacobians preserve power and folds add up." >}}

In the *Bassin des Iris*, incoming sunlight passes through an ornate stained-glass skylight before hitting the water, and the caustic pass tracks which colored glass pane each refracted ray traveled through. As ripples move across the bath, the colored floral patterns and dark lead lines of the ceiling drift and warp naturally across the submerged marble floor. A single 4096×4096 texture serves as both the visible skylight overhead and the optical filter driving the caustics below:

{{< figure src="/img/afterlight/stained-glass.jpg" width="480" alt="A square Art Nouveau stained-glass design of red and purple irises, dragonflies and a central sunburst inside blue borders." caption="iris/iris.webp. It's both the ceiling texture and the light source for the caustics below it." >}}

{{< figure src="/img/afterlight/iris.jpg" class="wide" alt="The Bassin des Iris: a marble hall with arches and columns washed in coloured light from a stained-glass ceiling, a swan fountain at the far end, and the coloured pattern rippling on the pool floor." caption="Bassin des Iris. Each patch of colour on the columns and the water is traced back to a cell in the image above." >}}

The trickiest optical problem in the whole project shows up in *La Régie*, a dry underground control booth looking into a flooded diving tank through a thick observation window. Because light travels from water through glass and into dry air before reaching your eye, standard water-surface refraction doesn't apply; instead, the vertex/fragment pipeline solves the inverse boundary problem (*"given a world vertex and a dry eye, find the slope of the incident air ray that reaches that vertex"*):

{{< figure src="/img/afterlight/regie.jpg" class="wide" alt="Looking through a large riveted window into a deep, green-blue flooded tank with sun shafts slanting down, debris on the tiled floor, and a desk in the foreground with a microphone, papers and a mug." caption="La Régie. The tank's far end is a flooded theatre stage." >}}

## The comments read like a rendering engineer's notes

What surprised me most while reading the bundle wasn't the math itself, which you can find in rendering textbooks, so much as the *diagnostic* tone of the shader comments. Again and again, they document not just the equation, but the exact visual artifact that prompted the line of code:

> Convert the subpixel normal variance to a wider GGX slope distribution. This suppresses single-pixel sparks on distant chips and grout edges.

> At grazing angles a constant world bias leaves a stationary crosshatch.

> Selecting one ceiling by the viewer's room would pop the distant shafts.

> Don't light through a wall just because the march ran out of steps.

Every one of those notes describes a classic real-time rendering tell: specular aliasing on thin edges, shadow-map acne, volumetric light popping when you cross a doorway, raymarched light leaking through geometry. Those are the exact rough edges that usually give away a browser demo, and you don't write fixes that specific unless something in the loop is actually inspecting rendered frames and spotting the defects.

## The camera does half the work

If you drag the "Bodycam lens" slider down to zero in the settings panel, Afterlight still looks like a well-lit 3D environment, yet your brain immediately recognizes it as computer graphics. Pull the slider back up, and it starts reading like real video footage. Everything between the raw linear HDR render and your monitor happens inside a single post-processing fragment shader:

{{< figure src="/img/afterlight/camera.svg" class="wide" alt="Ten steps in order: light meter, lens distortion and fringe, sharpen, bloom and sun flare, exposure with iris overshoot, vignette, white balance, film curve, grain, and lens housing mask." >}}

A few touches in that post-process chain stand out:

- **Auto-exposure with iris inertia.** The exposure meter samples the HDR buffer across a 32×20 grid with *"a ceiling on any single light source to keep the camera from hunting"*. When you step from a dark corridor toward a bright window, the virtual iris slightly overshoots and settles, mimicking a cheap camcorder servo.
- **Edge-only chromatic aberration.** Color fringing is zeroed out near the optical axis to *"keep the center of the image sharp"*, only separating toward the distorted corners.
- **Split-toned color grading.** Deep shadows are pushed subtly toward cool blue so the warm golden-hour sunlight pops against them:

```glsl
// Cool white balance at the low end preserves the amber light source.
float toe=1.-smoothstep(.038,.43,l);
vec3 balance=mix(vec3(1.,1.,1.02),vec3(.805,1.014,1.27),toe*bodycam);
```

- **Luminance-weighted sensor grain.** Noise drops off by 71% in bright highlights, matching how real CMOS sensors and film stocks behave.
- **Physical lens housing.** The dark rounded corners aren't just a vignette fade; they clip the frame into *"a thin rounded housing"* around a *"small wide-angle lens"*.

Pair that optical pipeline with subtle procedural breathing and footsteps on the camera rig (controlled by the "Body movement" slider) plus a toggleable flashlight that computes its own single-bounce indirect illumination across 32 visibility-tested sample points, and the illusion locks in. Human eyes forgive a tremendous amount of real-time rendering compromise once a frame carries the familiar flaws of a physical camera, a trick recent found-footage horror games have used to great effect.

## HDR output and procedural sound

Two smaller subsystems show the same refusal to cut corners. On displays that support High Dynamic Range, Afterlight doesn't even present its final pixels through the WebGL canvas. Instead, it spins up a second canvas backed by WebGPU in `rgba16float` mode with `toneMapping: { mode: "extended" }`, blits the post-processed frame across, and switches its filmic tone curve to an extended shoulder reaching 1,000 nits *"so variations in bright sky and reflected sunlight survive"*. On standard SDR monitors, it quietly falls back to WebGL presentation.

Audio gets a similar treatment. Despite downloading zero `.mp3` or `.wav` files, the pool is full of ambient sound: echoing water drips, running showers, drafts, and distant birds outside. An acoustics module synthesizes every sound effect in JavaScript from seeded noise, then procedurally constructs room-specific impulse responses and feeds them into Web Audio `ConvolverNode`s. Because wall dimensions and doorway openings are modeled in meters, the reverb tail shifts convincingly as you walk out of a cramped tiled shower stall and into the flooded theater.

## What the build says about the workflow

Even without seeing OpenAI's harness, several pieces of infrastructure shipped inside the client bundle only really make sense as guardrails built for (or by) an autonomous coding agent iterating in a closed loop:

**Content-hashed light bakes that refuse to fail silently.** Offline lighting is generated via `npm run bake`, which stamps content hashes of the scene geometry into its manifest. If someone edits a room's procedural geometry without re-running the baker, the runtime doesn't quietly draw misaligned shadows; it throws a clear diagnostic: *"Lighting layout changed. Re-run npm run bake."* Secondary wings gracefully fall back (*"Secondary layout has changed, using directional light only"*), and newly placed props automatically switch to *"ambient probes until the next bake"*. Those guardrails read like notes aimed straight at the next agent turn.

**A deterministic `?qa` inspection harness.** Appending `?qa` to the URL bypasses the title screen, pauses the `requestAnimationFrame` clock, preserves the WebGL drawing buffer, and mounts a clean automation API on `window.afterlight`:

```js
window.afterlight = {
  world, renderer, camera, pipeline, walker, s /* settings */,
  pose(x, y, z, yaw, pitch, roll),   // put the camera somewhere exact
  render(frames, dt),                // step the simulation deterministically
  photograph(...),                   // offline still
  checkHDR(),                        // render once through the HDR path
};
```

That API turns visual regression testing into ten lines of Playwright: teleport to exact coordinates, step 90 deterministic frames, grab a PNG, compare before and after. That is how I rendered the four-panel lighting breakdown earlier, and it is almost certainly how GPT-6.3 spotted and squashed subtle visual bugs like grazing-angle shadow crosshatching and subpixel grout sparkle.

**An offline shutter-smear mode.** Compiled behind a `RECORDING` shader define is an even heavier camera pass that reconstructs each pixel's 3D world coordinate, reprojects it across the previous and next camera matrices, and integrates motion blur with a rolling-shutter skew (*"a short readout delay bends verticals slightly on a whip turn"*). The in-game "Save still" button uses it, and the promo shots likely did too.

**Hardware-profiled quality presets.** The four quality tiers (Performance, Balanced, Native, and Ultra) scale volumetric ray-march steps from 25 up to 72 alongside ray and reflection buffer resolutions, tuned like budgets that were actually benchmarked rather than guessed.

## So why does it look so good?

If I had to rank what makes Afterlight cross the uncanny threshold from "browser graphics" to "place that feels real":

1. **Baked global illumination.** Computing five to seven bounces of offline indirect light is what turns harsh CG polygons into a cohesive sunlit room. Game engines like Unreal and Unity have leaned on lightmaps for twenty years; WebGL demos almost always skip them.
2. **Forgiving art direction.** Setting the scene in a decaying building at golden hour plays to the renderer's strengths: low sun angles carve dramatic silhouettes, dusty air justifies volumetric shafts, and rust and peeling plaster hide procedural seams.
3. **A believable camera model.** Auto-exposure inertia, edge distortion, cool shadow grading, and sensor grain make your eye read the frame as captured video rather than raw geometry.
4. **Sheer density of bespoke detail.** Eight million jittered triangles and roughly a hundred custom-generated signs, ledgers, blueprints, and weathered surfaces tell a consistent story about one specific building.
5. **Real physics where human eyes notice shortcuts.** Water refraction, flux-conserving caustics, and multi-medium glass optics got the heaviest shader budget because water is where cheap approximations immediately look fake.
6. **A visual feedback loop.** None of the polish above happens blind. Deterministic `?qa` renders and strict bake-staleness checks gave the model a way to look at its own frames, notice flaws, and iterate.

None of the individual rendering techniques here are brand new; lightmap atlases, ambient cubes, octahedral probes, and Jacobian caustics have been in *GPU Gems* chapters and GDC slides for ages. What *is* remarkable is seeing a single model execute the architecture, procedural modeling, decal storytelling, offline path-tracing pipeline, water optics, acoustics, and camera color grade for an entire twelve-room complex, checking its own screenshots along the way. Until very recently, pulling all of those disciplines together into one coherent piece took a studio team.

If I steal one idea from Afterlight for my own graphics projects, it will be that `?qa` URL hook. It takes almost no code to expose, and it gives an agent eyes on what its shaders actually draw.
