+++
title = "Why Afterlight Looks So Good"
date = "2026-12-13"
thumbnail = "/img/afterlight/hero.jpg"
author = "Archit"
description = "Taking apart Afterlight, a GPT-6.3 browser demo of an abandoned swimming pool, to see why it looks like a game and not like a WebGL demo. Baked light, geometry written as code, image-model textures, water optics and a fake bodycam."
tags = ["afterlight", "webgl", "three.js", "rendering", "reverse-engineering", "ai-agents"]
+++

Someone sent me [Afterlight](https://afterlight-piscine-des-ormes.openai.chatgpt.site/), a demo GPT-6.3 made. You walk around the Piscine des Ormes, an abandoned municipal swimming pool in France, at golden hour. It runs in a browser tab. My first reaction was that it looked like a screenshot from a console game, and my second was to find out how.

{{< figure src="/img/afterlight/hero.jpg" class="wide" alt="The main pool hall at golden hour. Sun pours through tall arched windows, light shafts cross the room, the drained pool is full of debris and puddles, and bunting hangs from the iron roof. The frame has a dark rounded border like a small camera lens." caption="The first frame you see. This is a live render in Chrome, not the trailer image." >}}

It's not one room. There are a dozen starting points in the menu, and each one has its own lighting, materials and water.

{{< figure src="/img/afterlight/mosaic.jpg" class="wide" alt="Twelve screenshots in a grid: a marble bath under a stained-glass ceiling, a sunny pool full of inflatables, an underwater view from a control room, a flooded theatre, an overgrown winter garden, a red-lit film archive, an observation gallery beside a tank, a children's paddling pool, a misty diving hall, a ticket foyer, a tiled shower room and a filter room corridor." caption="Bassin des Iris, Bassin n° 2, La Régie, Théâtre d'eau. Jardin d'hiver, Salle des films, Galerie vitrée, Pataugeoire. Le Plongeoir, Foyer des Naïades, Douches, Filtration." >}}

I can't see the prompts or the agent's transcript. What I can see is everything it shipped: about 2.2 MB of JavaScript in ten chunks, 112 texture and lighting files, and three JSON manifests. That turned out to be plenty. The shaders were shipped with their comments intact, roughly 460 lines of them, and they explain what each piece is for.

Short version: it looks good because it's built the way a game studio would build a single level, and then it's filmed through a cheap camera. Each half is worth looking at.

## What's in the bundle

The renderer is [three.js](https://threejs.org) on WebGL 2 with a lot of hand-written GLSL on top. When it finishes loading, the console prints its own stats:

```
Afterlight ready {shell: 89338, basin: 54986, roof: 139786, gallery: 190986, services: 114682}
{draws: 981, triangles: 7955446, textures: 257, resolution: [1600, 900]}
```

Eight million triangles in 981 draw calls. There's no glTF, no OBJ and no mesh file of any kind on the server. There are no audio files either. The ~110 MB download is all images: material textures, and the output of a lighting bake.

{{< figure src="/img/afterlight/pipeline.svg" class="wide" alt="Diagram. Offline: geometry written as code, images from an image model, and npm run bake, a path tracer with 768 to 2048 samples and 5 to 7 bounces that outputs a lightmap atlas, a probe volume, specular probes and contact factors. Every frame in the browser: surfaces, water, air, reflections and a bodycam camera, presented through WebGPU in HDR or WebGL in SDR." >}}

## The light is baked

The single biggest reason it looks real is that the indirect light was computed offline and shipped as textures. `light/charts.json` describes the bake for the main hall:

```json
{"width":4096,"height":1140,"samples":768,"bounces":5,
 "signature":"0faa9083ecd616ed", "charts":[ ...2054 entries... ]}
```

That's a 4096×1140 lightmap atlas with 2,054 UV charts, one per surface patch, from a bake with 768 samples per texel and five bounces. The two later wings got a heavier bake, 2048 samples and seven bounces, over 2.1 and 4.1 million vertices. Here's the atlas:

{{< figure src="/img/afterlight/irradiance.jpg" class="wide" alt="A dark texture atlas packed with thousands of rectangles of soft brownish and bluish light, each a flattened wall, floor or ceiling section of the building." caption="light/irradiance.webp. Every wall, floor and soffit in the hall, unwrapped and lit. The top half is light, the bottom half stores how the light changes across the surface." >}}

The second half of that image is clever. The comment in the shader says "the two atlas alpha channels are a signed, local derivative of irradiance. Tilt bevels and cracks into the actual incoming light." A plain lightmap is flat, so normal-mapped detail ends up lit from nowhere. Storing the gradient lets every crack in the plaster catch the real bounced light.

Things that move or got added late, like props and debris, don't fit a lightmap. They read from a probe volume. Each probe is an "ambient cube", six directional values. Reflections come from a second atlas of parallax-corrected probes, pre-filtered for each roughness level:

{{< figure src="/img/afterlight/specular.jpg" width="420" alt="A tall atlas of small diamond-shaped panoramas, each a view of the hall's roof and windows from one point, repeated at decreasing sizes and blurriness." caption="light/specular.webp. Octahedral reflection probes. Each row down is blurrier, for rougher surfaces." >}}

The demo's settings panel lets you turn the parts off. I used its hidden QA mode (more on that below) to render the same pose four times, adding one thing each time:

{{< figure src="/img/afterlight/ablation.jpg" class="wide" alt="Four versions of the same view. 1: harsh sun with pitch-black shadows. 2: light shafts and puddle reflections added, still black in the shade. 3: baked bounce light added, the roof, walls and mural become visible. 4: the bodycam lens added, with barrel distortion, darker corners, a cooler tint and a rounded frame." caption="Same camera, same frame. The bake does most of the work. The lens does the rest." >}}

Panel 1 is what most real-time WebGL scenes look like: correct sun, black shade. Panel 3 is the bake filling the room with warm light reflected off the floor. Without it the roof and the dolphin mural are gone.

## Geometry is code

Every tile, ladder, railing and pool float is generated by JavaScript when the page loads. The modelling code is in metres and full of small random offsets. This is a fragment that builds a chipped tile edge, de-minified:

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

`e(a, b)` is a seeded random range. Every 2 to 5 cm along the edge it lays a new cross-section and jitters it by a few millimetres. Nothing in the scene is a perfect box, and that's why the scene doesn't look like a CG test scene. There are 200+ functions like this in the pool module alone, plus separate modules for debris, textiles, the iris bath and the second wing.

Writing a building as code suits a language model. It can't push vertices around in Blender, but it can write `for` loops in metres, and it can rerun the bake when the code changes.

## Textures from an image model

The ~100 colour textures are where I'd guess an image model did the work. The sizes are odd (1254×1254, 1536×1192, 1774×887), and the content is too specific to come from a stock library. Look at the signage atlas:

{{< figure src="/img/afterlight/atlases.jpg" class="wide" alt="Two texture atlases. Left: rusty enamel signs reading ACCUEIL, INFIRMERIE, DOUCHES, VESTIAIRES, LOCAL TECHNIQUE, BASSIN, CAISSE and FERMÉ, a 1994 price list, a Bains de Lyon diving poster, a handwritten April 1994 receipts ledger and a punk flyer for a concert at the former pool in November 1997. Right: filter tank labels, pressure gauges, brass maker's plates from Ateliers Marion & Fils dated 1934, a blueprint of the filter room, a maintenance log and a closure notice dated 2 May 1994." caption="art/graf-foyer.webp and art/filtration.webp. Packed like a game's decal sheets." >}}

There's a whole backstory in these. The filters were built in 1934 by a Lyon firm. The pool closed to the public on 2 May 1994, and the ledger stops in April that year. By November 1997 squatters were holding benefit gigs in it. None of this is ever explained in the demo, but walking past it is why the place feels lived in. It's the same kind of environmental storytelling a level artist would do.

The base materials are generated too, as tileable sheets with matching normal maps:

{{< figure src="/img/afterlight/weather.jpg" width="400" alt="A tall atlas of wall surfaces: stained beige plaster, black mould with rust streaks, peeling paint over brick, cracked concrete and moss." caption="surface/weather.webp. Five stages of decay on one sheet." >}}

The shaders don't use these sheets as they are. A material function blends them over a triangular lattice so tiles don't visibly repeat ("in contrast to sampling fract(uv), derivatives stay continuous at a seam"). It also adds rust runs that follow window sills and "two generations of paint, with a surviving line above the glazed dado". Decay is the right art direction for this kind of project. A clean surface shows every flaw in a texture, and a ruined one hides them.

## Water, and the optics around it

Half of the rooms are about water, and the water shaders are the densest code in the project. The model wrote real optics. There's unpolarised Fresnel with total internal reflection, Snell refraction, and Beer absorption with separate red bands "so the short amber end of a tungsten spectrum remains visible through both windows". Light shafts in the water use a Henyey-Greenstein phase function.

{{< figure src="/img/afterlight/basin2.jpg" class="wide" alt="Bassin n° 2: a bright indoor pool full of beach balls, rings and an inflatable orca, with tree shadows and window bars across the tiled deck and a yellow water slide at the back." caption="Bassin n° 2. Window mullions refract at the waterline because the shadow lookup follows Snell's law." >}}

The caustics, the bright wobbly lines on the pool floor, are physically based. Most demos scroll a caustic texture. Afterlight takes the wave surface mesh, bends a ray through each triangle and projects it onto the floor. The brightness is the triangle's area on the surface divided by its area on the floor.

{{< figure src="/img/afterlight/caustics.svg" class="wide" alt="Diagram: sunlight passes through coloured stained-glass cells, refracts through a wavy water surface, and converges into bright spots or spreads into dim patches on the pool floor. Notes: Snell refraction, Fresnel loss and Beer absorption per colour band; absolute Jacobians preserve power and folds add up." >}}

In the Bassin des Iris the sun passes through a stained-glass ceiling first, and the shader tracks which coloured cell each ray went through. That's why the lead lines of the window drift across the marble at the bottom of the bath as the water moves. The ceiling itself is a single 4096² image:

{{< figure src="/img/afterlight/stained-glass.jpg" width="480" alt="A square Art Nouveau stained-glass design of red and purple irises, dragonflies and a central sunburst inside blue borders." caption="iris/iris.webp. It's both the ceiling texture and the light source for the caustics below it." >}}

{{< figure src="/img/afterlight/iris.jpg" class="wide" alt="The Bassin des Iris: a marble hall with arches and columns washed in coloured light from a stained-glass ceiling, a swan fountain at the far end, and the coloured pattern rippling on the pool floor." caption="Bassin des Iris. Each patch of colour on the columns and the water is traced back to a cell in the image above." >}}

The view from La Régie, a control booth with a window into a deep tank, is the hardest optics in the demo. You look through dry air, glass and then water, so the shader solves the inverse problem: "given a world vertex and a dry eye, find the slope of the incident air ray that reaches that vertex".

{{< figure src="/img/afterlight/regie.jpg" class="wide" alt="Looking through a large riveted window into a deep, green-blue flooded tank with sun shafts slanting down, debris on the tiled floor, and a desk in the foreground with a microphone, papers and a mug." caption="La Régie. The tank's far end is a flooded theatre stage." >}}

## The comments read like a rendering engineer's notes

This was the part I didn't expect. The comments explain the physics and also the failure each line prevents. A few:

> Convert the subpixel normal variance to a wider GGX slope distribution. This suppresses single-pixel sparks on distant chips and grout edges.

> At grazing angles a constant world bias leaves a stationary crosshatch.

> Selecting one ceiling by the viewer's room would pop the distant shafts.

> Don't light through a wall just because the march ran out of steps.

Each of these is a visual bug that someone saw, named and fixed. Shimmering highlights, shadow acne, volumetrics popping at a doorway, light leaking through walls. These are the bugs that make a WebGL demo look like a WebGL demo. An agent can only find them by looking at its own output, and that leads to the workflow.

## The camera does half the work

Turn the "Bodycam lens" slider to zero and the scene still looks good, but it looks rendered. Turn it back up and it looks like footage. Everything between the HDR render and your screen happens in a single fragment shader:

{{< figure src="/img/afterlight/camera.svg" class="wide" alt="Ten steps in order: light meter, lens distortion and fringe, sharpen, bloom and sun flare, exposure with iris overshoot, vignette, white balance, film curve, grain, and lens housing mask." >}}

Some details I liked:

- The auto exposure meters the HDR image at 32×20 points with "a ceiling on any single light source to keep the camera from hunting". When the light changes, the iris overshoots a little and settles, like a cheap camera.
- Chromatic fringing only happens at the edges: "keep the centre of the image sharp".
- Shadows are pushed slightly blue so the amber sun stands out. That's colour grading, done in the shader.
- The grain is 71% weaker in highlights, the way film and sensor noise behave.
- The rounded black corners are "a thin rounded housing" past the edge of a "small wide-angle lens".

```glsl
// Cool white balance at the low end preserves the amber light source.
float toe=1.-smoothstep(.038,.43,l);
vec3 balance=mix(vec3(1.,1.,1.02),vec3(.805,1.014,1.27),toe*bodycam);
```

There's also a walking camera with breathing and head bob (the "Body movement" slider), plus a flashlight with its own one-bounce indirect light. It samples 32 points in the lit area and tests visibility from each one.

This is the cheapest trick in the project and maybe the most effective. Our eyes forgive a lot of rendering when the image looks like it came from a camera. Found-footage games have relied on that for years.

## HDR output

On an HDR display the demo doesn't present through WebGL. It opens a second, WebGPU canvas configured as `rgba16float` with `toneMapping: { mode: "extended" }` and copies the frame there. The film curve then gets a longer shoulder that runs up to 1,000 nits, "so variations in bright sky and reflected sunlight survive". Without HDR it falls back to the plain WebGL canvas.

## Sound

No audio files are downloaded. The acoustics module synthesises everything from a seeded random generator: drips, showers, wind, birds outside. It also builds the reverb impulse responses in code and feeds them into Web Audio `ConvolverNode`s. Walls with door gaps are described in metres, so sound changes as you move between rooms. The flooded theatre sounds different from the tiled showers.

## What the build says about the workflow

I don't know what GPT-6.3 was told, but some of what shipped only makes sense as tooling for an agent working in a loop.

**A separate bake step with checks.** Lighting is produced by `npm run bake` and every output is content-hashed in a manifest. If geometry changes without a rebake, the loader doesn't silently render wrong light. It says so: "Lighting layout changed. Re-run npm run bake." For the two wings it degrades instead, with "Secondary layout has changed, using directional light only". Props that are newer than the bake get "ambient probes until the next bake". These messages are written for whoever runs the code next, and that's probably the model itself.

**A QA mode.** Add `?qa` to the URL and the page skips the intro, stops the animation loop, keeps the drawing buffer and exposes `window.afterlight`:

```js
window.afterlight = {
  world, renderer, camera, pipeline, walker, s /* settings */,
  pose(x, y, z, yaw, pitch, roll),   // put the camera somewhere exact
  render(frames, dt),                // step the simulation deterministically
  photograph(...),                   // offline still
  checkHDR(),                        // render once through the HDR path
};
```

That's a harness for taking the same picture again after every change. Set a pose, step 90 frames, screenshot, compare. I used it myself to make the four-panel comparison above, and it took about ten lines of Playwright. I'm fairly sure this is how the model caught the crosshatching shadows and sparkling grout from the previous section. It looked at the screenshots.

**An offline camera.** Behind a `RECORDING` define the final shader reconstructs each pixel's world position. It projects that position with the previous and next camera, then smears along the path with a rolling-shutter skew ("a short readout delay bends verticals slightly on a whip turn"). It's used by the "Save still" button, and I'd guess for the trailer image too.

**Quality tiers measured in ray budget.** Performance, Balanced, Native and Ultra change the march steps (25 to 72), ray resolution and reflection resolution. That looks like the output of profiling on several machines, not guesses.

## So why does it look so good?

In rough order of how much each matters:

1. **Baked global illumination.** Five to seven bounces of light, computed offline, is what separates "lit room" from "3D scene". It's what Unreal and Unity do with Lightmass and Enlighten, and most WebGL demos skip it.
2. **Art direction that forgives.** Golden hour, dust in the air, decay everywhere. Low sun gives strong shapes and long shadows, the light shafts give depth, and grime hides texture seams.
3. **A camera model.** Exposure that adapts, a lens that distorts, a grade that cools the shadows, grain. It reads as footage.
4. **Density of authored detail.** Eight million triangles of jittered geometry and a hundred textures written for this one building, with its own history.
5. **Correct optics where your eye checks.** Water, glass and reflections are where fakes fall apart, and that's where most of the shader code went.
6. **A feedback loop.** Deterministic QA renders, a bake that refuses stale data, and error messages aimed at the next run. All the craft above depends on the model being able to see what it made.

None of the techniques are new. Lightmap baking, ambient cubes, octahedral probes and flux-conserving caustics are all in GPU Gems and old GDC talks. What's new is one model doing level design, material work, the offline baker, the optics and the colour grade for a single building, and checking its own frames along the way. That used to take a team.

If I were stealing one thing for my own projects, it would be the `?qa` hook. It's cheap to build, and it gives an agent a way to see what its code renders.
