+++
title = "tvOS on a Raspberry Pi 4, in 42 Hours"
date = "2026-12-12"
thumbnail = "/img/rpi-xnu-tvos/pi-home.jpg"
author = "Archit"
description = "A dev log of booting Apple's XNU kernel and the real tvOS 26.4 user interface on a Raspberry Pi 4, first in QEMU and then on the board under my TV, by steering Claude Code and Codex."
tags = ["rpi-xnu-tvos", "xnu", "tvos", "raspberry-pi", "qemu", "reverse-engineering", "ai-agents", "dev-log"]
+++

Just before 1 a.m. on December 11, I pasted this prompt into Claude Code:

> I want to port XNU tvOS to raspberry pi 4.
>
> it looks like tvOS has been bootable on Mi box and someone has got zsh on pi, but not the tvOS UI.
>
> Can you work on this?
> - First start with doing background researhc and write a implementation plan
> - Setup project, download and install required source, libs, deps etc
> - Research and setup raspberry pi qemu so that you can test locally
> - Start with basic - see if we can get simple xnu booting
> - Then work on tvOS UI

Along with those instructions, I included a handful of reference links: [tansanrao](https://tansanrao.com)'s write-ups on booting Apple's XNU kernel to a `zsh` prompt in QEMU and on a Raspberry Pi 5, his [xnu-on-pi](https://github.com/tansanrao/xnu/tree/xnu-on-pi) kernel branch, and [twilight-xnu](https://github.com/dvg987/twilight-xnu), a project that got full tvOS running on a Xiaomi Mi Box.

Forty-two hours later, the Raspberry Pi sitting under my living room TV booted into this:

{{< figure src="/img/rpi-xnu-tvos/pi-home.jpg" class="wide" alt="Photo of a wall-mounted TV showing the tvOS Home screen on a bright blue background with the words Hello, world in large white letters, and a row of app icons at the bottom: a blue Hi tile, Apple TV, Arcade, Photos, FaceTime and Music. A clock reads 4:06 PM at the top right." caption="December 12, 17:23. tvOS 26.4 running on a 4 GB Raspberry Pi 4B from a USB stick. The Hi tile is HelloTV, a custom app we built; the time is off because the Pi has no real-time clock." >}}

What you're looking at is Apple's real tvOS 26.4 user interface (`PineBoard`, `HeadBoard`, `backboardd`, and the rest of the system daemons) pulled straight from an Apple TV HD firmware image and running unmodified on a custom build of Apple's open-source XNU kernel. Underneath it is a $55 ARM board with no GPU driver, no Secure Enclave, and no Apple HDMI controller. All of the code is up at [arkits/rpi-xnu-tvos](https://github.com/arkits/rpi-xnu-tvos).

I didn't write the kernel patches myself. Claude Code did almost all of the engineering in one marathon thread, while Codex stepped in twice when we got stuck. My job was picking the target, typing "continue", ferrying USB sticks back and forth between my Mac and the living room, and filming my TV with my phone. Mostly filming my TV.

{{< figure src="/img/rpi-xnu-tvos/timeline.svg" class="wide" alt="Vertical timeline in Pacific time. December 11: 00:55 first prompt, 01:27 kernel console on the QEMU framebuffer, 03:53 Apple logo, 05:56 tvOS Home screen, 08:49 keys move the focus, 11:27 idle CPU 400 to 45 percent, 12:15 HVF 57-60 fps, 15:55 all 11 apps, 17:34 HelloTV, 18:27 first real Pi boot shows a rainbow, 21:21 loader text on the TV, 21:34 4 GB and GIC fixes, 23:29 STILL NOT WORKING WTF, 23:47 Codex reads the Claude logs. December 12: 00:07 cachecheck, 00:19 XNU on four cores to darwin#, 00:53 Codex writes a USB 3 driver, asleep until 16:30, 16:57 SIGILL in launchd, 17:23 Home screen on the Pi, 18:21 USB remote, 18:42 1500 MHz, 18:48 start the GPU work." >}}

## Why this was even plausible

The implementation plan Claude wrote during its first hour ([docs/PLAN.md](https://github.com/arkits/rpi-xnu-tvos/blob/main/docs/PLAN.md)) is still my favorite document in the repository, mostly because it immediately figured out which version of tvOS could actually survive on a Raspberry Pi 4.

On paper, modern Apple binaries shouldn't run on a Pi 4 at all. Every Apple TV made since the A9 is compiled for 16 KB memory pages and newer ARM instruction extensions. The Pi 4's Cortex-A72 is an older ARMv8.0 core that only supports 4 KB pages, which is why tansanrao's XNU port runs with a 4 KB page size. If every supported Apple TV expected 16 KB pages, the project would have been over before it started.

Fortunately, there is one holdout: the 2015 Apple TV HD (`AppleTV5,3`). It runs on an Apple A8, which is also an ARMv8.0 chip using 4 KB pages, and remarkably, Apple still ships tvOS 26 for it. Rather than assuming that meant the binaries were safe to run, Claude downloaded the Apple TV HD's tvOS 26.4 IPSW (build `23L243`), decrypted the system volume with `ipsw`, and verified what was inside:

- Every system binary it inspected was compiled as plain `arm64` rather than `arm64e`, meaning no Pointer Authentication (PAC) instructions to trip over.
- Disassembling roughly 2.3 million instructions across `dyld`, `launchd`, `backboardd`, `libobjc`, `CoreFoundation`, `QuartzCore`, and `libswiftCore` turned up zero ARMv8.1+ instructions.
- All code-signing hashes were chunked for 4 KiB pages.
- tvOS 26.4 runs on Darwin 25.4 (`xnu-12377`), the exact same kernel generation as tansanrao's Pi port, so the syscall and Mach trap tables already matched.

There was one CPU feature those checks didn't catch, and it wouldn't surface for another 40 hours. More on that later.

Having compatible user-space binaries only solves half the problem, though. Apple open-sources the core XNU kernel, not the closed-source kernel extensions that iOS and tvOS expect around it: things like `AMFI` for code signing, `Sandbox`, `IOSurface`, `IOMobileFramebuffer`, `AppleKeyStore`, and FairPlay. We didn't have to build those from scratch either. The [HakiOS](https://github.com/oosexgang/hakios-xnu-kernel) project had already booted iOS 26 on Snapdragon phones by writing open-source stand-ins for those exact kexts, and their bring-up notes (`darwin26-boot.md`) became our roadmap. Better yet, both HakiOS and tansanrao's branch were built on `xnu-12377.121.6`, so most of the HakiOS patches applied cleanly.

{{< figure src="/img/rpi-xnu-tvos/stack.svg" class="wide" alt="Layer diagram. Bottom: Raspberry Pi 4B, BCM2711 with four Cortex-A72 cores without AES or SHA. Above it the Pi firmware and an Embedded Swift loader. Above that XNU xnu-12377 with three boxes: tansanrao's port, HakiOS stand-ins, and new Pi and tvOS work including SDHCI and USB root disks, tvpi-keys, USB HID, virtio-net, crypto emulation, cache cleans, 4 GB and GIC fixes. Top: Apple's unmodified tvOS 26.4 userland, with libtvpi injected into six processes." >}}

## Day one: QEMU

Thirty minutes after my first prompt, at 01:27, we hit our first visual milestone in QEMU. Tansanrao's port had only output text over a serial port; Claude updated the Embedded Swift bootloader to request a display framebuffer from the Pi's VideoCore mailbox so XNU could draw its text console directly on screen.

{{< figure src="/img/rpi-xnu-tvos/first-framebuffer.jpg" class="wide" alt="Screenshot of white kernel log text on black: VM map ranges, zone_init lines, scheduler messages, ending in suspend_cluster_powerdown_locked" caption="01:27. XNU's video console on QEMU raspi4b's framebuffer." >}}

From there, the real grind began: convincing Apple's unmodified userland to stay alive on a board Apple has never heard of. By the end of the project, our bring-up notebook ([docs/TVOS-BRINGUP.md](https://github.com/arkits/rpi-xnu-tvos/blob/main/docs/TVOS-BRINGUP.md)) had grown to 24 sections, each documenting a fresh wall we hit. A few of the early failures give a good sense of what that bring-up looked like:

**Fitting a 2.4 GB shared cache onto a 2 GB board.** Because `dyld`'s shared cache alone is larger than the 2 GB of RAM on QEMU's virtual Pi 4, booting from a RAM disk was impossible. Claude wrote an SDHCI driver so XNU could mount an emulated SD card, then unpacked the tvOS root volume onto a 16 GB case-sensitive HFS+ disk image. Even building that image had two traps: files had to be copied with `ditto --nopreserveHFSCompression` because open-source XNU lacks Apple's proprietary LZFSE compression kexts, and copying files as my normal macOS user left everything owned by `uid 501` instead of `root`. Rather than asking me for `sudo`, Claude wrote a small Python tool (`hfs-chown.py`) that rewrote the file ownership directly inside the unmounted image's HFS+ catalog B-tree.

**`dyld` failing to map the shared cache.** Even when XNU is compiled for 4 KB pages, `vm_shared_region_create` assumes any 64-bit shared region uses a 16 KB submap. As soon as `dyld` tried to map the shared cache into a 4 KB user process, the mapping failed. Changing a single line in `vm_shared_region.c` fixed it.

**`keybagd` forcing a reboot loop.** On every boot, `keybagd` looked for a Secure Enclave, failed to find one, logged `REBOOTING INTO RECOVERY MODE`, and called `reboot()`. Claude patched the kernel on BCM2711 to ignore user-space reboot calls and simply log the offending process. When `reboot()` returns an error, `keybagd` exits, and because its `launchd` plist sets `AllowCrash`, the rest of the boot carries on without it.

**`configd` crashing on a `nil` device model.** tvOS figures out what hardware it is running on by reading Apple-specific nodes from the device tree; without them, `configd` crashed trying to set the model name to `nil`. Claude wrote `mkidentity-tv.py` to extract the root and `/product` properties from the Apple TV HD's firmware device tree (`DeviceTree.j42dap.im4p`) and had our bootloader splice them in at startup. As far as userland is concerned, the Pi is a genuine Apple TV HD.

**`backboardd` crashing on missing container paths.** Because our kernel had no user personas or data-protection classes, `containermanagerd` rejected every lookup, handing `backboardd` a `nil` container path that crashed it on launch. Rather than faking all of Apple's data-protection machinery inside the kernel, Claude created `libtvpi`, a small shim dylib for patching user-space behavior on the fly. Normally `launchd` strips `DYLD_*` environment variables when spawning system daemons, so we borrowed another trick from HakiOS and had the kernel inject `DYLD_INSERT_LIBRARIES` at `exec` time for targeted binaries. `libtvpi` started out as a single swizzled method inside `containermanagerd`; by the time we were done, it had grown to 1,084 lines injected across six processes.

At 03:53, those fixes got us our first real tvOS pixels:

{{< figure src="/img/rpi-xnu-tvos/bootlogo.jpg" width="640" alt="The white Apple logo centred on a black screen" caption="03:53. backboardd's boot overlay." >}}

Getting past that Apple logo turned out to be the hardest problem of the first night.

### A frame without a GPU

With no GPU driver present, CoreAnimation fails to initialize Metal or OpenGL ES and falls back to its built-in software renderer. We knew from HakiOS that software rendering was enough to bring up iOS, yet on tvOS the screen went pitch black right after the boot logo. Watching the framebuffer logs showed every frame calling `SwapBegin` followed immediately by `SwapCancel`, never `SwapEnd`.

To see why frames were being aborted, Claude wired a user-space stack walker into the kernel's framebuffer stub and traced the cancel back to `CA::WindowServer::IOMFBDisplay::finish_update`. Unlike iOS, tvOS expects to hand finished frames off to a dedicated hardware display scaler (`AppleM2ScalerCSCDriver`). When CoreAnimation looks up that driver and comes up empty, it doesn't fall back to a CPU blit; it simply drops the frame on the floor.

{{< figure src="/img/rpi-xnu-tvos/framepath.svg" class="wide" alt="Flow diagram: CoreAnimation software renderer, then copy_surface which wants the M2 scaler and drops the frame, then the libtvpi patch replacing vtable slot 0xb8 with a CPU row copy, then MiniIOMobileFramebuffer scaling 1920x1080 to 1280x720, then the VideoCore framebuffer on HDMI 0." >}}

Claude worked around this inside `libtvpi` with a two-piece hook in `backboardd`. First, it pre-populates the `dispatch_once` token and static Mach port inside `CA::ScalerUtil::get_io_service()`, fooling CoreAnimation into thinking a hardware scaler is present so it won't abort the update early. Second, after verifying that the function pointer matches build `23L243`, it overwrites slot `0xb8` of `CA::WindowServer::IOSurface`'s C++ vtable, replacing the hardware scaler invocation with a small routine that locks both surfaces and copies the pixel rows on the CPU.

On the very next boot, a real UIKit interface finally appeared, though not the one we wanted:

{{< figure src="/img/rpi-xnu-tvos/preboard-recovery.jpg" width="640" alt="tvOS Recovery Mode dialog: Your Apple TV seems to be experiencing problems, with Reset All Settings, Restore and Restart buttons" caption="04:16. PreBoard's Recovery Mode." >}}

Because none of our early test runs had shut down cleanly, PineBoard's failed-boot counter (`Boot count:45 / Incremented boot count to 46`) had quietly ticked past its recovery threshold until tvOS concluded the device was broken. Updating our disk-image script to wipe `BootCount` before each boot got us past Recovery Mode.

That bought us exactly one frame of PineBoard before the UI froze for 15 minutes, logging `Waiting for latches to close... timed out`. Disassembling `-[PBDisplayManager wakeDisplayWithReply:]` showed why: before finishing startup, PineBoard waits for Apple's HDMI controller (`IOAVController`) to report that the connected television is awake. Because the Pi has no `IOAVController`, that completion handler never ran. Another small `libtvpi` hook answers on its behalf:

```objc
/* -[SSDisplay setState:completion:]: completion(BOOL ok, NSError *error), on SSDisplay's queue */
static void
display_set_state(__unused id self, __unused SEL selector, long long state, void (^completion)(BOOL, NSError *))
{
	if (display_state_calls++ < 4) {
		fprintf(stderr, "libtvpi: PineBoard: display state %lld: done (no HDMI port to drive)\n", state);
	}
	if (completion != nil) {
		dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
			completion(YES, nil);
		});
	}
}
```

Even after that, the window server rendered a handful of frames and then went completely still, leaving every `backboardd` thread parked cleanly in `mach_msg`. Tracking this down uncovered my favorite bug of the entire project.

{{< figure src="/img/rpi-xnu-tvos/vsync.svg" class="wide" alt="Two timelines. Apple hardware: the vsync callback's third value is the refresh period, so next refresh is t1 plus 16.7 ms, after the pending update, and CoreAnimation renders. HakiOS stand-in: the third value is a refresh count, so next refresh is t1 plus a few ticks, before the update, and CoreAnimation waits for a later refresh that never comes." >}}

When the display driver fires a vsync notification, `IOMFBServer::vsync_callback` expects its third argument to be the display's refresh *period* (roughly 16.7 ms in Mach time units), which CoreAnimation adds to the current timestamp to figure out when the next frame deadline will arrive. HakiOS's framebuffer stand-in, originally written for iOS, was passing a sequential frame *count* in that third slot instead. Adding a tiny integer like `5` to the current timestamp produced a "next refresh" deadline only nanoseconds in the future, already earlier than any pending UI update. Convinced it had missed the window, CoreAnimation politely waited for a later refresh that did the exact same math forever, only redrawing when a display-state change forced an immediate flush. It came down to a single argument in a C callback, spotted by reading `QuartzCore` disassembly.

At 05:56, five hours after pasting the initial prompt, the real tvOS Home screen came up:

{{< figure src="/img/rpi-xnu-tvos/home-topshelf.jpg" class="wide" alt="tvOS Home screen with a large Photos flower icon as the Top Shelf image and two apps in the row: Photos and Settings" caption="05:56. The tvOS Home screen on QEMU's raspi4b, roughly four minutes from power-on. Out-of-box setup is bypassed with ForceNoBuddy so it doesn't block waiting for a Siri Remote." >}}

### Giving it a remote

Reaching the Home screen was great, except we had no way to interact with it. QEMU's `raspi4b` machine didn't expose Bluetooth or a USB controller our kernel could drive, leaving only the emulated UART serial port. So Claude turned the serial port into a remote control.

{{< figure src="/img/rpi-xnu-tvos/keys.svg" class="wide" alt="Flow diagram: a serial byte from tv-key.sh or a USB HID report goes to /dev/tvpi-keys, a 512-byte kernel ring with one reader, then to libtvpi inside backboardd which turns ESC [ C into HID usage 0x4f through a virtual HID service, then to tvOS where the focus moves." >}}

Whenever user space holds `/dev/tvpi-keys` open, the kernel's console driver diverts incoming serial bytes into a 512-byte ring buffer. Inside `backboardd`, `libtvpi` reads from that device, registers two virtual IOHID services (a keyboard and a consumer-control device), and translates incoming bytes into `IOHIDEventCreateKeyboardEvent` calls. As far as tvOS can tell, a physical Bluetooth keyboard is paired. Running `scripts/tv-key.sh right select` from a macOS terminal shifted focus across the screen and opened Settings:

{{< figure src="/img/rpi-xnu-tvos/settings.jpg" class="wide" alt="tvOS Settings: an Apple TV icon on the left and a list on the right: General, Profiles and Accounts, Video and Audio, Screen Saver, AirPlay and Apple Home, Remotes and Devices, Accessibility, Apps, Network, System" caption="08:49. Settings, navigated and opened over the emulated serial port." >}}

Up to that point Claude had been running QEMU headless and grabbing screenshots. I asked it to launch QEMU in a regular window so I could poke around myself, and ten minutes later I sent over this screenshot:

{{< figure src="/img/rpi-xnu-tvos/qemu-stuck.jpg" class="wide" alt="A QEMU window whose kernel log stops at 242 seconds on the line suspend_cluster_powerdown_locked calling sched_update_powered_cores to suspend powerdown" caption="\"is it still running? looks stuck\"" >}}

Claude's initial hunch was macOS App Nap throttling a backgrounded QEMU window. To its credit, it immediately noted that this was unconfirmed, switched me over to VNC as a workaround, and wrote *"App Nap is the likely cause, not confirmed"* in the README. Two hours later, while profiling boot times, it found the actual bug: `IOKitInitializeTime()` blocks for up to 30 seconds waiting for a hardware real-time clock that the Raspberry Pi doesn't have. On normal runs that burned 30 seconds of dead time on every single boot; occasionally, the timeout timer failed to fire at all and left the kernel wedged forever. Removing that wait cut boot time from roughly 240 seconds to 190, and the hang never came back. (Why a lone timer can occasionally go missing is still an open question in the bring-up notes.)

### 400% CPU on an idle TV

Even once the system booted reliably, moving between icons ran at a painful 2 to 3 frames per second. Before blaming the software renderer, Claude built a lightweight `top` command into the kernel to inspect CPU load, and discovered that an "idle" Home screen was pegging all four virtual cores at roughly 397%. Almost none of that load was the UI itself:

{{< figure src="/img/rpi-xnu-tvos/cpu.svg" class="wide" alt="Bar chart of CPU use on an idle Home screen: imagent 120 to 210 percent, parsecd 80 to 90, homed 30 to 45, SiriHeadlessService 73 plus launchd 120 and logd 34 answering it, audiomxd's Bluetooth plugin 46 plus launchd 90 for 220 lookups a second. Total about 397 percent before and 45 percent after." >}}

Background daemons for iMessage (`imagent`), Siri and Spotlight suggestions (`parsecd` and `SiriHeadlessService`), and HomeKit (`homed`) were spinning endlessly trying to reach accounts and networks that didn't exist. Worse still, adding an XPC tracer to `libtvpi` caught `audiomxd`'s Bluetooth audio plugin polling for `bluetoothd` (a daemon we had already removed) about 220 times per second. That worked out to 53,000 failed service lookups in four minutes, every single one processed and logged by `launchd`. Disabling those unneeded background jobs and moving the Bluetooth HAL plugin out of the way brought idle CPU load down from nearly 400% to 45%.

### 60 frames a second

Next I typed *"continue all and optimize. aim for smooth 60 fps"*, and Claude gave me a straight answer: no amount of daemon tuning was going to hit 60 fps under QEMU's software instruction translator (TCG), where rendering a single 1080p frame in software took 300 to 400 ms. To run at full speed, we had to stop translating ARM instructions in software and execute the guest directly on my Mac's M3 Pro cores via Apple's `Hypervisor.framework` (HVF).

Switching to HVF exposed two new bottlenecks:

- **An infinite fault loop from ARMv8.1 security features.** Apple's M3 implements Privileged Access Never (PAN), an ARMv8.1 feature that prevents the kernel from reading user-space memory unless explicitly toggled. Because our kernel was built for an ARMv8.0 Cortex-A72 without PAN, `copyin` didn't know it needed to clear the flag. Under HVF, every exception entry automatically turned PAN on, causing the very first `copyin` to fault. That fault triggered another exception with PAN still set, locking the CPU at 100% in an endless loop. Claude caught it by adding a fault-loop detector that prints a trace whenever the exact same fault fires 1,000 times in a row.
- **VM-exit thrashing on disk reads.** Under TCG emulation, our SD driver's 4-byte programmed-I/O (PIO) reads were cheap function calls. Under hardware virtualization, every 4-byte MMIO read forced a costly VM exit out to the host. Switching the driver to DMA (ADMA2) would eliminate those exits, except QEMU's Pi SD controller model cleared the DMA bit in its capability register even though its underlying implementation supported it. Claude patched and rebuilt QEMU from source to advertise DMA, then upgraded the XNU SDHCI driver to use ADMA2.

{{< figure src="/img/rpi-xnu-tvos/perf.svg" class="wide" alt="Two bar charts for three configurations. Frames a second while the focus moves: TCG 2 to 3, HVF with SD by PIO 30 to 32, HVF with SD by ADMA2 57 to 60. Seconds from QEMU start to Home screen: about 190, about 6 minutes, and 94." >}}

HVF alone took navigation from 2–3 fps to about 30 fps, and the DMA switch took us the rest of the way to a smooth 57–60 fps while cutting boot time down to 94 seconds. With PIO, background disk reads had been tying up CPU cores in VM exits right while the window server was trying to composite frames.

### Every app, and one of ours

Up to that afternoon, the Home screen only showed two icons: Photos and Settings. I opened a second Claude thread and asked, *"the current tvos build only has 2 apps. can we add more?"*

There were 54 app bundles sitting in `/Applications`, and PineBoard's default Home screen layout lists 13 top-level apps (11 of which actually exist in the 26.4 IPSW; `TVMovies` and `TVShows` are gone). Three separate checks were hiding the other nine:

1. `LaunchServices` had only registered 7 of the 54 bundles in `/Applications`. Any app requesting a data container asked for a user persona; because our kernel had no personas, `InstalledContentLibrary` quietly returned `nil` and dropped the app. Teaching `libtvpi` to tell `lsd` and `installd` that the device doesn't use personas brought all of them into LaunchServices.
2. PineBoard filters the Home screen against a provisioning manifest it tries to download from Apple's servers.
3. PineBoard explicitly hides FaceTime when the device model is an Apple TV HD.

Bypassing those filters gave us the full 11-app grid:

{{< figure src="/img/rpi-xnu-tvos/home-apps.jpg" class="wide" alt="tvOS Home screen app grid: TV, Arcade, Photos, FaceTime, Music, Fitness, App Store, Podcasts, Search, Computers, Settings" caption="15:55. All 11 apps." >}}

Actually opening them is a mixed bag. Settings works normally, and Photos and Fitness get as far as the iCloud sign-in prompt. FaceTime launches, immediately complains that it wants an iPhone for Continuity Camera, and exits. The media and storefront apps (TV, Arcade, Music, and the App Store) sit on an endless loading spinner; sampling their call stacks showed them blocked on a MIG call inside obfuscated FairPlay routines in `AppleMediaServices`, waiting on DRM hardware that isn't there.

Since most of Apple's built-in apps wanted iCloud or FairPlay, my next prompt was *"make a simple hello world app and get it running"*. `HelloTV` is 89 lines of Objective-C compiled against the stock Xcode tvOS SDK and ad-hoc signed, which our kernel's `AMFI` stand-in accepts as platform code. Oddly enough, the hardest part was the icon: tvOS ignores plain PNGs and demands a multi-layer parallax icon stack, so Claude wrote a Swift script to render the image layers and compiled them into an asset catalog with `actool`.

{{< figure src="/img/rpi-xnu-tvos/hello-home.jpg" class="wide" alt="tvOS Home screen with a purple gradient Top Shelf reading Hello, world, and the row of apps starting with a blue Hi tile" caption="17:34. HelloTV first in the row, with its own Top Shelf image." >}}

{{< figure src="/img/rpi-xnu-tvos/hello-app.jpg" width="640" alt="HelloTV running: Hello, world, tvOS on XNU on a Raspberry Pi 4, a Press me button, and Pressed 2 times" >}}

## Night one: the real Pi

Back at 13:20 I had asked Claude to prepare a bootable USB image. Around 18:30 I finally plugged a freshly flashed USB drive into the Raspberry Pi 4 behind my TV. The Pi's bootloader diagnostic screen flashed past, and then this stayed up for minutes:

{{< figure src="/img/rpi-xnu-tvos/pi-rainbow.jpg" width="640" alt="Photo of a TV showing the Raspberry Pi's rainbow test square: a soft gradient of purple, pink, yellow, green and blue" caption="The Pi firmware's rainbow splash screen, which stays up until software initializes a framebuffer." >}}

Up to this moment, QEMU had booted every build without complaint. What the next twenty-four hours drove home is just how forgiving QEMU is compared to real silicon: it doesn't model data-cache coherency, it skips the Pi firmware's `EL2` handoff, it ignores GIC security states, and its virtual Cortex-A72 supports optional instructions that Broadcom left out of the Pi 4.

{{< figure src="/img/rpi-xnu-tvos/ladder.svg" class="wide" alt="Table of ten real-hardware failures in order with cause and fix: rainbow forever from the mailbox request stuck in the D-cache; rainbow while the LED says fine from the alpha byte; still rainbow from the cable in HDMI 1; dies after Entering XNU from page tables sized for 2 GB; invalid banked GIC state from the Non-secure GIC view; cpu 1 failed to boot from cores parked at EL2; cpu 1 failed to boot again from missing cache cleans; darwin# but no tvOS from no USB storage driver; launchd signal 4 from missing AES and SHA; Home screen at 20 to 45 fps from the 600 MHz clock." >}}

### Debugging with a phone camera

I didn't have a USB-to-serial cable yet, which meant the only telemetry Claude could get from the board was whatever I described or filmed on my phone. To get visibility into early boot, Claude turned the Pi's green activity LED into a single-bit debugger, shipping each test build with a distinct blink code and a lookup table explaining what each pattern meant.

It took three tries just to make the blink codes unambiguous. The first build used steady-on to mean "running", which didn't help when I reported *"both red and green are steady on"* because the Pi firmware can leave that LED lit on its own. The second build flashed three quick pulses at entry, which looked just like the firmware's own USB storage activity. On the third round, Claude added an unmistakable preamble of five slow blinks that the firmware never produces, followed by numbered pulse groups counting through every step of the VideoCore framebuffer request.

I recorded a video of the board booting, and Claude decoded the LED timeline frame by frame:

{{< figure src="/img/rpi-xnu-tvos/led.svg" class="wide" alt="LED timeline read from a phone video: five slow blinks at 11 to 16 seconds, groups of one to three at 17 to 23 seconds, a 0.4 second firmware reply, four blinks at 25 to 27 seconds when the screen was granted, five to seven blinks at 29 to 41 seconds, then steady on. Verdict: the loader got its screen, but the cable was in HDMI 1." >}}

According to the blinks, the loader was succeeding. Those first few rounds *had* fixed two genuine hardware display bugs along the way: flushing the VideoCore mailbox buffer out of the CPU's data cache so the GPU firmware wouldn't read stale RAM, and setting `framebuffer_ignore_alpha=1` in `config.txt` because both XNU and tvOS write `0x00` into the alpha byte, which the Pi's display hardware otherwise treats as 100% transparent over the rainbow splash. Yet my TV was still showing the rainbow square. Finally, Claude inspected a still frame from my very first video of the Pi and spotted the real reason: my micro-HDMI cable was plugged into `HDMI 1`, while the firmware allocates the framebuffer on `HDMI 0`.

I moved the cable over one port. Immediately, the bootloader screen came up crisp and clear:

{{< figure src="/img/rpi-xnu-tvos/pi-bootloader.jpg" class="wide" alt="The Raspberry Pi 4 bootloader status screen on a TV: Raspberry Pi 4 4GB, bootloader c305221a Sep 3 2020, boot mode USB-MSD, SD card not detected, volume RPIBOOT, Read config.txt, Read start4.elf" >}}

A second later, our Swift loader's console text appeared on the TV. I typed *"Progress!!!"*:

{{< figure src="/img/rpi-xnu-tvos/pi-loader.jpg" class="wide" alt="Photo of a TV with a dark blue background and white loader text: RAM ranges, the boot bank and the VideoCore hole, the framebuffer address, ENTROPY seed PASS: RNG200, 256 bytes, and Entering XNU at EL1" caption="21:21. The loader on real hardware: memory map, framebuffer, hardware RNG, and the jump into XNU." >}}

### Five more bugs

Right after printing `Entering XNU at EL1`, the screen froze. Claude added three LED blinks at XNU's very first instruction alongside an early screen print; the blinks fired, meaning execution reached the kernel, but no text appeared. Realizing that QEMU had been emulating a 2 GB Pi 4 while my physical board was a 4 GB model, Claude configured QEMU to match a 4 GB revision (`0xc03114`, `-m 4G`) and immediately reproduced the hang. XNU's bootstrap page tables only reserved room for 2 GB of RAM, and on the 4 GB board our loader was handing it 3 GB.

Expanding the bootstrap tables got us to the next panic on the TV: `BCM2711: invalid banked GIC state on CPU 0`. QEMU's default interrupt controller (GIC) model doesn't emulate ARM TrustZone security worlds. On a real Pi, the firmware drops into the kernel in the Non-secure world, where the GIC group registers read back as zero and ignore writes. Claude added an opt-in QEMU flag (`RPX_GIC_SECURITY=1`) to match the Non-secure register view, reproduced the exact panic locally, and fixed the kernel's GIC initialization check.

On the next boot, XNU's white-on-blue kernel log raced down the screen, the TV went black, and the Pi instantly reset, too fast to read what killed it. To catch the crash without a serial cable, Claude pinned a high-contrast yellow-on-red trace bar along the bottom of the screen and paused 0.7 seconds on each checkpoint so my phone camera could capture it:

{{< figure src="/img/rpi-xnu-tvos/pi-vcattach.jpg" class="wide" alt="Photo of a TV with XNU's kernel log in white on blue: zone_init lines, scheduler and logging setup, and a red bar at the bottom reading init_iokit: vcattach returned" caption="The console handoff worked. Whatever reset the board came after it." >}}

Two iterations later, after mirroring serial panic text onto the framebuffer as well, the final line before the reboot finally showed up on video:

```text
panic(cpu 0 caller …): cpu 1 failed to boot for the first time, waited 1 seconds  @processor.c:1068
```

On real hardware, the Pi's firmware parks secondary cores (CPUs 1 to 3) in its own spin-table loop at `EL2`, whereas XNU's secondary CPU startup code expects cores to enter at `EL1`. We had never hit this in QEMU because QEMU boots all four cores straight into our loader, which drops them to `EL1` immediately. Claude updated the loader to hijack cores 1–3 at startup, drop them to `EL1`, and hold them in its own spin loop for XNU. I flashed the stick, plugged it back into the Pi, and filmed the TV. Same panic.

### "STOP WASTING MY TIME"

By 23:30 I had been walking a USB stick back and forth between my desk and the TV for five straight hours. My patience ran out:

> STOP WASTING MY TIME TRYING TO TRY RANDOM THINGS. THIS VERY ANNOYING -- FIGUIRE OUT WHY THIS IS NOT HAPPENING IN QEMU. RESEARCH ONLINE FOR BETTER RASPBERRY PI EMULATORS. COME BACK WHEN YOU ACTUALLY HAVE SOMETHING USEFUL TO TEST

At the exact same time, I opened Codex and pointed it at the repository, my Claude transcript, and the latest boot video:

> Can you go through this codebase and my logs with Claude. I'm trying to get XNU tvOS on Raspberry Pi. It works on qemu but not on real hardware.

Reading the session cold, Codex spotted the panic frame 20.9 seconds into my video within minutes. It noticed that dropping secondary cores from `EL2` to `EL1` without initializing `VPIDR_EL2` and `VMPIDR_EL2` leaves `EL1` reading garbage CPU IDs, fixed both registers, and added a fallback allowing XNU to continue booting on CPU 0 alone if a secondary core ever failed to come up. Both changes made it into the working build, and Codex also spun up a read-only Claude review subagent that came back with a ranked list of remaining hardware suspects.

Meanwhile, the main Claude thread took my all-caps demand literally. It dispatched subagents to evaluate Arm FVP, gem5, Renode, Corellium, and Simics, looking for anything that both emulated a Raspberry Pi 4 and modeled CPU caches. None of them fit: FVP models caches on different boards, while gem5's cache model wouldn't have exposed this class of MMU-off coherency bug. So Claude wrote its own tool instead: `tools/cachecheck`, a 483-line QEMU TCG plugin that simulates a write-back cache per 8-byte word, tracks `DC CVAC`/`CIVAC`/`CVAU`/`IVAC`/`ZVA` and set/way maintenance instructions, and flags any MMU-off data read or instruction fetch that would observe stale RAM on real silicon.

{{< figure src="/img/rpi-xnu-tvos/cache.svg" class="wide" alt="Diagram: CPU 0 with caches on writes start-up data into its D-cache, the line is never cleaned because flush_dcache was empty, RAM keeps the old value, and CPU 1 with its MMU and caches off reads RAM directly, gets the old value and never comes up." >}}

Running `cachecheck` against the kernel I had just tried on the TV immediately flagged 51 stale memory reads during secondary CPU bring-up, starting right at the reset vector's first data loads. That led straight to the culprit: the BCM2711 board header defined `__ARM_COHERENT_IO__`, a flag meant for Apple Silicon that turns XNU's `flush_dcache()` into a no-op. Apple's memory fabric keeps even MMU-off reads coherent across cores, so Apple chips don't need explicit cache cleans there. On a Cortex-A72, CPU 0's startup pointers sat dirty in its data cache while CPU 1 woke up with its MMU and caches disabled, reading uninitialized values straight from RAM. (Tansanrao's Pi 5 port had already added the missing cache cleans; the Pi 4 configuration didn't have them.) With real cache flushes enabled, `cachecheck` reported zero stale reads.

That blowup also left behind a permanent project memory rule that Claude reads at the start of every session:

> Don't hand the user a Pi 4 image to try unless the fix has been shown to work in a test that can reproduce the failure. Plain QEMU passing proves nothing for real-hardware-only bugs (caches, EL2/firmware state, GIC security).

At 00:19, the Pi booted XNU across all four cores and reached `init: startup PASS` on the minimal boot ramdisk, not tvOS. Confused, I asked *"its not booting the launcher??? whats next"*, and Codex pointed out the obvious gap: our kernel only had an SDHCI storage driver, so it expected the 16 GB tvOS root filesystem on a microSD card. I didn't own a microSD card; I had been booting everything off a USB thumb drive. Could we put the entire tvOS root volume on the USB stick too?

Fifteen minutes later, Codex had written a bootable USB mass-storage stack for XNU: an xHCI bulk-only SCSI driver talking to the Pi 4's VL805 USB 3 controller. It uses a single-stick partition layout with a custom MBR signature (`RPUX`), a FAT32 boot partition, and a 16 GiB HFSX root partition starting at LBA `524288`, verifying the HFSX volume header before allowing any writes. To prove it worked before asking me to flash anything, Codex patched QEMU to map a system-bus xHCI controller at the VL805's physical address and booted tvOS all the way to the Home screen from a virtual USB stick. Along the way, it also warned me that my Mac was down to 3.4 GiB of free disk space because Claude was building another 16 GB disk image in a neighboring directory. I spent a few minutes in a separate Claude session deleting 23 GB of old snapshots.

Then I went to sleep.

## Day two: the Home screen

At 16:32 the next afternoon, I plugged a 64 GB SanDisk USB stick into my Mac and had Claude image it. Back on the Pi, Codex's USB 3 driver worked on the very first try: it enumerated the drive, mounted the HFSX tvOS volume, launched `/sbin/launchd`, and promptly went black:

{{< figure src="/img/rpi-xnu-tvos/pi-launchd-sigill.jpg" class="wide" alt="Photo of a TV showing kernel text on blue: NVRAM setup, root SuperSpeed port 3, root HFSX at LBA 524288, mounted tvOS, loading /sbin/launchd, sandbox and FairPlay messages, both CPUs registered" caption="16:57. Codex's USB driver worked on the first try. launchd did not." >}}

By then my USB-to-serial cable had been delivered, so we finally had a real UART console, though the terminal showed nothing at first. I sent Claude a photo of my GPIO wiring, and it immediately spotted that I had swapped the white (`RX`) and green (`TX`) leads, while also warning me to disconnect the red 5 V wire since the Pi already had its own USB-C power supply.

{{< figure src="/img/rpi-xnu-tvos/pi-serial.jpg" width="480" alt="Close-up of a Raspberry Pi 4 in a black case, with red, black, green and white jumper wires from a USB serial cable on the GPIO header" caption="Claude read the wiring off this photo: green and white swapped, and the red 5 V wire connected." >}}

With the wires corrected, the panic printed cleanly over serial: `launchd ended by signal 4` (`SIGILL`). The faulting instruction was `0x4e284841`: `AESE`.

That was the blind spot from our hour-one binary audit. Claude had verified that the Apple TV HD binaries contained zero ARMv8.1+ instructions, which was completely true and still missed the problem. Hardware `AES` and `SHA` instructions aren't part of ARMv8.1; they live in the *optional* ARMv8.0 Cryptography Extension. Every 64-bit Apple chip ever made includes that extension, so tvOS's `corecrypto` executes `AESE` unconditionally without checking feature registers. QEMU's default `cortex-a72` CPU enables crypto instructions too, which is why every emulated boot succeeded. Broadcom, however, built the Pi 4's BCM2711 without the crypto block (`ID_AA64ISAR0_EL1` = `0x10000`, indicating CRC32 only).

This time Claude followed its new memory file strictly:

1. First, it wrote a QEMU patch (`qemu-a72-nocrypto.patch`) that masks off the crypto bits and reports the BCM2711's exact ID registers, reproducing the `launchd` `SIGILL` panic locally on an untouched kernel.
2. Next, it built an instruction emulator inside XNU's undefined-instruction handler covering all 16 missing opcodes (`AESE`, `AESD`, `AESMC`, `AESIMC`, the `SHA1` and `SHA256` families, and 64-bit `PMULL`), and validated the implementation by running 20,000 randomized test vectors per instruction against my Mac's native ARM crypto hardware.
3. Only after the patched, crypto-less QEMU booted all the way to the Home screen did we write a new image to the USB stick.

{{< figure src="/img/rpi-xnu-tvos/pi-apple-logo.jpg" width="640" alt="Photo of a TV showing the white Apple logo on black, with a small yellow lightning bolt in the top right corner" caption="17:19. \"It's booting…. There is a yellow lighting icon on the right?\" The bolt is the Pi firmware's under-voltage warning." >}}

Four minutes after the Apple logo appeared, at 17:23, I sent Claude the photo at the top of this post with *"Success!!!"*. Claude sent a Right arrow over the serial cable, and the focus highlight moved smoothly from `Hi` over to `TV`.

### A remote, and a clock

Sending arrow keys from a laptop terminal over UART wasn't much of a living-room setup, so my next prompt was *"add usb keyboard support"*. On a Raspberry Pi 4, full- and low-speed USB input devices sit behind an internal USB 2.0 hub built into the VL805 controller, which means the xHCI driver has to configure the hub's Transaction Translator before talking to a keyboard. QEMU's virtual USB hub doesn't model Transaction Translators, so that path got its very first test on the physical Pi, where it worked on the first try.

The catch was that the input device I actually wanted to use from the couch wasn't a plain boot-protocol keyboard. It was a 2.4 GHz wireless air-mouse remote (`1915:1025`, a Nordic dongle) that multiplexes four distinct HID report types (consumer media keys, keyboard, mouse, and system control) behind report IDs. Claude had me plug the receiver into my Mac, recorded every button press with a small HID capture utility, and wrote a general HID report-descriptor parser for the kernel (fuzz-tested on the host under ASan and UBSan against 200,000 random descriptors). Mapping the remote's `AC Back` consumer key to Apple TV's `Menu` action gave us a proper couch remote:

{{< figure src="/img/rpi-xnu-tvos/pi-remote-home.jpg" class="wide" alt="Photo of a hand holding a black air-mouse remote in front of a TV showing the tvOS Home screen with the Apple TV wordmark and the app row" >}}

{{< figure src="/img/rpi-xnu-tvos/pi-remote-hello.jpg" class="wide" alt="Photo of the TV running HelloTV: Hello, world, tvOS on XNU on a Raspberry Pi 4, a Press me button, and Pressed 5 times, with the remote in the foreground" caption="18:21. \"amazing! it works. but the performance isnt good\"" >}}

Navigating worked, though launching an app took several seconds. To see where the time was going, Claude added a periodic `pi:` status line to the serial log every 10 seconds printing the ARM clock rate, throttle flags, core temperature, and emulated crypto traps per second. Two bottlenecks jumped out immediately.

{{< figure src="/img/rpi-xnu-tvos/piperf.svg" class="wide" alt="Left: crypto traps a second at peak in QEMU, 409 thousand with one trap per instruction and 85 thousand when batched. Right: the Pi's ARM clock, 1500 MHz for the first minute then 600 MHz before the fix, and 1500 MHz throughout after it." >}}

First, emulating AES one instruction at a time was taking a full kernel exception on every opcode, peaking at 409,000 traps per second in QEMU while the UI came up. Because optimized AES routines issue crypto and NEON instructions back to back in tight blocks, Claude updated the trap handler to stay in kernel mode and step forward through consecutive crypto and plain SIMD instructions, handling up to 256 instructions per exception. That cut peak trap volume nearly fivefold during boot, settling to just a few hundred traps per second once the Home screen is up.

The much bigger surprise was the CPU clock. At power-on, the Pi 4 firmware runs the ARM cores at 1500 MHz for roughly a minute, then drops them down to 600 MHz and waits for the OS to ask for more. Linux's `cpufreq` driver requests full speed; our kernel never asked. The telemetry showed zero throttle flags and a cool 45 °C board temperature, so power and heat weren't holding us back; we were simply running at two-fifths clock speed. A single VideoCore mailbox call (`SET_CLOCK_RATE` on clock 3) locked the cores at `1500 MHz` (`pi: ARM clock set to 1500 MHz: ok`). Even stuck at 600 MHz, the software renderer had been holding 20 to 45 fps while moving focus across the Home screen; jumping to 1500 MHz made app launches dramatically snappier.

## Where it stands

CPU rendering at 1080p only goes so far, of course. At 18:43 I typed *"still slow! why not add gpu support!"*, followed five minutes later by *"yes start the GPU work. aim for 4k 60fps"*. Claude was candid about the scope of what I was asking: QEMU has no emulation for the Pi 4's VideoCore VI GPU, which means every piece of graphics driver work has to be validated on real hardware. The plan is to target OpenGL ES rather than Metal, since tvOS 26 still ships `OpenGLES.framework` and HakiOS already proved out that path on a Qualcomm GPU. That session is running while I write this. We'll see how far it gets.

Here is where the project stands tonight:

- **40 commits** in [rpi-xnu-tvos](https://github.com/arkits/rpi-xnu-tvos), plus **31 kernel commits** on [arkits/xnu](https://github.com/arkits/xnu/tree/rpi4-tvos) touching 103 files and adding 16,752 lines (a healthy share of which come from HakiOS's kext stand-ins).
- Roughly **2,100 tool calls** in the main Claude Code thread, which filled its context window and compacted ten times over the 42 hours.
- **Seven Claude sessions and two Codex sessions** in total. Two of those Claude runs were subagents spawned by other agents: one researching ARM emulators for the main Claude thread, and another reviewing CPU bring-up code for Codex. The second Codex session was a side experiment running `PineBoard`, `HeadBoard`, and `backboardd` directly as macOS processes atop Xcode's tvOS simulator runtime.
- **24 sections** in the bring-up notebook ([docs/TVOS-BRINGUP.md](https://github.com/arkits/rpi-xnu-tvos/blob/main/docs/TVOS-BRINGUP.md)), easily the single most valuable file in the repo: every context compaction threw away chat history, while the notebook kept the hard-won details intact.
- Around **20 phone videos and photos** of my living room TV.

Plenty still doesn't work. The out-of-box Setup assistant has to be skipped because it waits to pair a Siri Remote over Bluetooth. Any storefront app hangs waiting on FairPlay DRM hardware. Networking only exists inside my patched QEMU build via `virtio-net`, since we haven't written a driver for the Pi's onboard Ethernet or Wi-Fi yet. And the UI won't feel genuinely fluid until hardware GPU acceleration lands.

{{< figure src="/img/rpi-xnu-tvos/input-focus-settings.jpg" width="640" alt="tvOS Home screen with Settings focused, its gear icon large as the Top Shelf image" >}}

Looking back, there are three things I'd do differently next time:

**Make the emulator stop lying before touching real hardware.** Every single hardware failure we hit came down to QEMU being more forgiving than a physical Pi 4: ignoring dirty caches, skipping the firmware's `EL2` core handoff, omitting GIC security states, defaulting to 2 GB of RAM, and exposing crypto instructions the BCM2711 doesn't have. Every fix that went smoothly started by patching QEMU to reproduce the crash locally first. Every fix that burned an hour was a guess sent straight to a USB stick.

**Buy the serial cable on day one.** Blinking Morse-like status codes on an activity LED and decoding them frame by frame from iPhone videos was genuinely clever. It also cost me five hours of carrying a thumb drive back and forth between two rooms.

**Bring in a second agent with fresh eyes.** Codex didn't solve the secondary-core hang on its own, but reading the Claude transcript cold let it spot the panic in my video within minutes. Later that night, it wrote the USB 3 storage driver that got tvOS onto the board while I slept.

Forty-two hours ago, one project had booted XNU to a `zsh` prompt on a Pi and another had booted tvOS on a Mi Box. Now the Raspberry Pi sitting under my TV does both, and its Home screen says *Hello, world*.
