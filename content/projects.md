---
title: "Stuff that I've worked on"
layout: "projects"
intro: "Things I've built across web, games, tooling, and data visualization. Most started because something annoyed me or looked fun to take apart."
projects:
  - name: "tandem"
    icon: "/img/project-icons/tandem.png"
    year: "2026"
    status: "wip"
    tagline: "KDE Connect client for macOS, written in Rust."
    description: "Read and answer your Android texts on a Mac, get phone notifications as native banners with inline reply, and share clipboard, files and media control. Works with the stock KDE Connect Android app, so there's nothing to install on the phone."
    highlights:
      - "RCS through a small Go helper that pairs with Google Messages the way messages.google.com does."
      - "A fake phone in the CLI speaks the real protocol over loopback, for end-to-end tests and UI work without a device."
    tech: ["Rust", "GPUI", "Go", "SQLite", "TLS"]
    links:
      - label: "site"
        url: "https://arkits.github.io/tandem/"
      - label: "github"
        url: "https://github.com/arkits/tandem"
      - label: "blog post"
        url: "/posts/tandem"
  - name: "moonlight-rs"
    icon: "/img/project-icons/moonlight-rs.svg"
    year: "2026"
    status: "wip"
    tagline: "Moonlight game-streaming client and Sunshine-compatible host in Rust."
    description: "A gpui desktop client with hardware decoding and zero-copy rendering, plus a host that streams to moonlight-qt, the mobile apps, or any browser over WebRTC. Client and host share one Rust implementation of the GameStream protocol, with no moonlight-common-c."
    highlights:
      - "Vectorised Reed-Solomon FEC (NEON, AVX2, SSSE3): parity for a 4K60 frame went from 4.3 ms to 0.10 ms."
      - "Loss recovery without keyframes on NVENC, x264, AMF, Quick Sync and VideoToolbox."
    tech: ["Rust", "gpui", "VideoToolbox", "FFmpeg", "NVENC", "WebRTC"]
    links:
      - label: "docs"
        url: "https://arkits.github.io/moonlight-rs/"
      - label: "github"
        url: "https://github.com/arkits/moonlight-rs"
      - label: "blog post"
        url: "/posts/moonlight-rs"
  - name: "tagore"
    icon: "/img/project-icons/tagore.png"
    year: "2026"
    status: "wip"
    tagline: "Self-hosted AI co-author for long-form fiction."
    description: "A manuscript editor where the agent edits through tracked suggestions instead of a chat window. You accept or reject each change, from a single word up to a whole chapter."
    highlights:
      - "Block-level diff editing: every change is validated against the saved chapter before it shows up as a suggestion."
      - "Layered, token-budgeted context (story bible, characters, lorebook) keeps long stories consistent."
    tech: ["TypeScript", "Bun", "tRPC", "React", "SQLite", "TipTap"]
    links:
      - label: "github"
        url: "https://github.com/arkits/tagore"
  - name: "gpu-demo-gallery"
    year: "2026"
    tagline: "72 GPU vendor tech demos from 1997 to 2014, playable in the browser."
    description: "Ports of 3dfx, NVIDIA, ATI, Matrox, STMicroelectronics and ELSA demos to Rust and wgpu. Each one reads the original models, textures, shaders and audio, and runs on WebGPU, WebGL2 and as a native app."
    highlights:
      - "Shader translators from DXBC, PTX and NVIDIA vertex programs to WGSL, with Direct3D 11 tessellation and CUDA kernels run as compute."
      - "Formats, constants and controls recovered from the original executables by static analysis. The original programs were never run."
    tech: ["Rust", "wgpu", "WebGPU", "WGSL", "WebAssembly"]
    links:
      - label: "play"
        url: "https://gpu-demo-gallery.pages.dev"
      - label: "github"
        url: "https://github.com/arkits/gpu-demo-gallery"
      - label: "blog post"
        url: "/posts/gpu-demo-gallery"
  - name: "road-rash"
    icon: "/img/project-icons/road-rash.png"
    icon_pixelated: true
    year: "2026"
    tagline: "Native C++/SDL3 port of the 1996 Windows Road Rash."
    description: "Runs the game natively on macOS, Linux, Windows, Android, and in the browser via WebAssembly, with no emulation at runtime. Includes online multiplayer for two to eight riders."
    highlights:
      - "Simulation matches the original tick for tick in recorded races."
      - "All 223 original menu items pass the layout sweep; most captured screens match pixel for pixel."
    tech: ["C++20", "SDL3", "WebAssembly"]
    links:
      - label: "play"
        url: "https://road-rash.archit.xyz/"
      - label: "github"
        url: "https://github.com/arkits/road-rash"
      - label: "blog post"
        url: "/posts/road-rash"
  - name: "carrom"
    icon: "/img/project-icons/carrom.svg"
    year: "2026"
    tagline: "3D carrom in the browser."
    description: "Human vs. bot under simplified ICF singles rules, with deterministic physics, procedural PBR materials, and synthesized audio."
    highlights:
      - "Pure TypeScript physics engine: the same board and shot always produce the same frame trace."
      - "Bot runs a seeded rollout search on the real engine inside a Web Worker."
    tech: ["TypeScript", "React Three Fiber", "Zustand", "Web Audio"]
    links:
      - label: "play"
        url: "https://carrom.archit.xyz"
      - label: "github"
        url: "https://github.com/arkits/carrom"
      - label: "blog post"
        url: "/posts/carrom"
  - name: "ludo"
    icon: "/img/project-icons/ludo.svg"
    year: "2025"
    tagline: "Real-time multiplayer Ludo."
    description: "Room-based games for two to four players with password-protected rooms, anonymous nicknames, and classic rules."
    tech: ["TypeScript", "React", "Convex"]
    links:
      - label: "play"
        url: "https://ludo.archit.xyz"
      - label: "github"
        url: "https://github.com/arkits/ludo"
      - label: "blog post"
        url: "/posts/ludo"
  - name: "next-bart"
    icon: "/img/project-icons/next-bart.png"
    year: "2023"
    tagline: "When's the next train?"
    description: "Shows the next BART service between two stations you pick, built on BART's GTFS realtime feeds."
    tech: ["TypeScript", "Next.js", "GTFS-RT"]
    links:
      - label: "live"
        url: "https://next-bart.vercel.app/"
      - label: "github"
        url: "https://github.com/arkits/next-bart"
  - name: "flyby"
    year: "2022"
    tagline: "The FLYBY2 screensaver, rebuilt for the web."
    description: "A Rust port of Soji Yamakawa's 90s Windows screensaver that matches the original C code bit for bit, wrapped in a small engine with air shows, free flight and a GPU renderer. Runs in the browser and natively."
    highlights:
      - "The original C compiles into a reference harness; 105 of 105 frame comparisons are byte-identical."
      - "Holds 120 fps at Retina full screen with depth of field, shadows and bloom on."
    tech: ["Rust", "wgpu", "WebAssembly", "WebGPU"]
    links:
      - label: "live"
        url: "https://flyby.archit.xyz/"
      - label: "github"
        url: "https://github.com/arkits/flyby"
      - label: "blog post"
        url: "/posts/flyby"
  - name: "spring-boot-actuator-cli"
    year: "2021"
    tagline: "CLI companion for Spring Boot Actuator."
    description: "A command-line app that inspects Actuator endpoints and prints data in human-friendly formats for debugging and operations."
    image: "/img/sba-cli.png"
    image_alt: "spring-boot-actuator-cli output"
    highlights:
      - "Designed parsers for multiple Actuator endpoints."
      - "Added config file support for multi-service fleets."
    tech: ["Go", "Java", "Spring Boot"]
    links:
      - label: "github"
        url: "https://github.com/arkits/spring-boot-actuator-cli"
      - label: "blog post"
        url: "/posts/sba-cli"
  - name: "onhub-web"
    year: "2021"
    tagline: "Per-device traffic history for Google Wifi."
    description: "A Go server on a Raspberry Pi that polls Google's private Foyer API once a second, keeps every answer, and serves a live React UI plus a Prometheus endpoint for Grafana."
    image: "/img/ohw-web-ui.png"
    image_alt: "onhub-web dashboard"
    highlights:
      - "Signs in as Google's OnHub app with a two-step token exchange and caches the token."
      - "Exports whole-network and per-device upload and download to Prometheus."
    tech: ["Go", "React", "Prometheus", "Grafana"]
    links:
      - label: "github"
        url: "https://github.com/arkits/onhub-web"
      - label: "blog post"
        url: "/posts/onhub-web"
  - name: "historian"
    icon: "/img/project-icons/historian.svg"
    year: "2020"
    tagline: "Search your browser history properly."
    description: "A personal archive that collects pages I visit, songs I play and videos I like into one timeline, with Postgres full-text search. Started in 2020, rewritten in 2022 and again in 2026."
    highlights:
      - "Chrome and Firefox extension batches page visits to the server with an API key."
      - "A generated tsvector column with a GIN index; queries use websearch syntax."
    tech: ["TypeScript", "Bun", "React", "tRPC", "PostgreSQL"]
    links:
      - label: "live"
        url: "https://historian.archit.xyz/"
      - label: "github"
        url: "https://github.com/arkits/historian"
      - label: "blog post"
        url: "/posts/historian"
  - name: "exige"
    icon: "/img/project-icons/exige.png"
    icon_pixelated: true
    year: "2020"
    tagline: "UAM traffic visualizer."
    description: "A proof-of-concept visualizer for UAM and UTM data streams with live mapping and event overlays."
    image: "/img/exige.png"
    image_alt: "Exige map visualization"
    tech: ["JavaScript", "React", "Mapbox", "Socket.IO"]
    links:
      - label: "live"
        url: "https://arkits.github.io/exige"
      - label: "github"
        url: "https://github.com/arkits/exige"
  - name: "chaddi-tg"
    year: "2019"
    tagline: "Telegram bot for games, economy, and community."
    description: "A bot that has lived in my friends' group chat since 2019: a fake currency, a dice game that mutes people, a spaCy-powered mom joke generator, and an AI that can search seven years of chat history."
    highlights:
      - "/mom tags a message with spaCy and builds a joke around its transitive verb."
      - "10 million stored messages, readable by the /ai command through tool calls."
    tech: ["Python", "python-telegram-bot", "PostgreSQL", "spaCy", "OpenRouter"]
    links:
      - label: "telegram"
        url: "https://t.me/chaddibot"
      - label: "github"
        url: "https://github.com/arkits/chaddi-tg"
      - label: "blog post"
        url: "/posts/chaddi-tg"
  - name: "newtab"
    icon: "/img/project-icons/newtab.png"
    year: "2015"
    tagline: "Personal new tab dashboard."
    description: "A configurable start page that surfaces news, now-playing music, and shortcuts to daily tools."
    image: "/img/newtab.png"
    image_alt: "newtab dashboard"
    tech: ["JavaScript"]
    links:
      - label: "live"
        url: "https://newtab.archit.xyz/"
      - label: "github"
        url: "https://github.com/arkits/newtab"
---
