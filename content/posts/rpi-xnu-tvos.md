+++
title = "tvOS on a Raspberry Pi 4, in 42 Hours"
date = "2026-12-12"
author = "Archit"
description = "A dev log of booting Apple's XNU kernel and the real tvOS 26.4 user interface on a Raspberry Pi 4, first in QEMU and then on the board under my TV, by steering Claude Code and Codex."
tags = ["rpi-xnu-tvos", "xnu", "tvos", "raspberry-pi", "qemu", "reverse-engineering", "ai-agents", "dev-log"]
+++

At five to one in the morning on December 11 I pasted this into Claude Code:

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

Between those lines were five links. Two were [tansanrao](https://tansanrao.com)'s posts about booting XNU to a zsh prompt on QEMU's Pi 4 and on a real Pi 5. Then his [xnu-on-pi](https://github.com/tansanrao/xnu/tree/xnu-on-pi) branch, and [twilight-xnu](https://github.com/dvg987/twilight-xnu), which runs full tvOS on a Xiaomi Mi Box.

Forty-two hours later the Raspberry Pi under my TV showed this:

{{< figure src="/img/rpi-xnu-tvos/pi-home.jpg" class="wide" alt="Photo of a wall-mounted TV showing the tvOS Home screen on a bright blue background with the words Hello, world in large white letters, and a row of app icons at the bottom: a blue Hi tile, Apple TV, Arcade, Photos, FaceTime and Music. A clock reads 4:06 PM at the top right." caption="December 12, 17:23. tvOS 26.4 on a 4 GB Raspberry Pi 4B, booted from a USB stick. The Hi tile is HelloTV, an app we built. The clock is wrong because the Pi has no real-time clock." >}}

That's Apple's own tvOS user interface: PineBoard, HeadBoard, backboardd and the rest, from the Apple TV HD's 26.4 firmware, running unmodified on Apple's open-source kernel on a $55 ARM board. No GPU driver, no Secure Enclave, no HDMI controller tvOS would recognise. The code is at [arkits/rpi-xnu-tvos](https://github.com/arkits/rpi-xnu-tvos).

I didn't write the kernel patches. Claude Code did nearly all of it in one long thread, and Codex stepped in twice at the moments that mattered. My jobs were picking the target, typing "continue", plugging USB sticks into the Mac and back into the Pi, and filming my TV with my phone. A lot of filming.

{{< figure src="/img/rpi-xnu-tvos/timeline.svg" class="wide" alt="Vertical timeline in Pacific time. December 11: 00:55 first prompt, 01:27 kernel console on the QEMU framebuffer, 03:53 Apple logo, 05:56 tvOS Home screen, 08:49 keys move the focus, 11:27 idle CPU 400 to 45 percent, 12:15 HVF 57-60 fps, 15:55 all 11 apps, 17:34 HelloTV, 18:27 first real Pi boot shows a rainbow, 21:21 loader text on the TV, 21:34 4 GB and GIC fixes, 23:29 STILL NOT WORKING WTF, 23:47 Codex reads the Claude logs. December 12: 00:07 cachecheck, 00:19 XNU on four cores to darwin#, 00:53 Codex writes a USB 3 driver, asleep until 16:30, 16:57 SIGILL in launchd, 17:23 Home screen on the Pi, 18:21 USB remote, 18:42 1500 MHz, 18:48 start the GPU work." >}}

## Why this was even plausible

The plan Claude wrote in its first hour is still the best part of the repo ([docs/PLAN.md](https://github.com/arkits/rpi-xnu-tvos/blob/main/docs/PLAN.md)). It mattered because it picked the right tvOS.

The Pi 4's Cortex-A72 is an ARMv8.0 core with no 16K page granule, which is why tansanrao's kernel uses 4K pages. Every Apple TV since the A9 expects 16K pages and newer instructions. The Apple TV HD (AppleTV5,3, an A8) is different. It's also ARMv8.0 with 4K pages, and Apple still ships it tvOS 26. Claude downloaded the 23L243 IPSW, decrypted the system volume with `ipsw`, and checked instead of guessing:

- every binary it looked at is plain `arm64`, not `arm64e`, so no pointer authentication;
- zero ARMv8.1+ instructions in about 2.3 million instructions of dyld, launchd, backboardd, libobjc, CoreFoundation, QuartzCore and libswiftCore;
- code signatures use 4 KiB pages;
- tvOS 26.4 is Darwin 25.4, the same xnu-12377 release as tansanrao's kernel, so the syscall and Mach trap tables line up.

One thing these checks didn't cover took 40 hours to show up. I'll come back to it.

The other half of the plan was borrowing. [HakiOS](https://github.com/oosexgang/hakios-xnu-kernel) had already put iOS 26 on Snapdragon phones with stand-ins for Apple's closed kernel extensions: AMFI, Sandbox, IOSurface, IOMobileFramebuffer, AppleKeyStore, even FairPlay. Their notes, `darwin26-boot.md`, became the map. Their kernel is the same xnu-12377.121.6 as tansanrao's, so most of the patches applied as they were.

{{< figure src="/img/rpi-xnu-tvos/stack.svg" class="wide" alt="Layer diagram. Bottom: Raspberry Pi 4B, BCM2711 with four Cortex-A72 cores without AES or SHA. Above it the Pi firmware and an Embedded Swift loader. Above that XNU xnu-12377 with three boxes: tansanrao's port, HakiOS stand-ins, and new Pi and tvOS work including SDHCI and USB root disks, tvpi-keys, USB HID, virtio-net, crypto emulation, cache cleans, 4 GB and GIC fixes. Top: Apple's unmodified tvOS 26.4 userland, with libtvpi injected into six processes." >}}

## Day one: QEMU

By 01:27 the kernel's text console was drawing on a framebuffer the loader got from the VideoCore mailbox. tansanrao's port only had a serial console, so this was new.

{{< figure src="/img/rpi-xnu-tvos/first-framebuffer.jpg" class="wide" alt="Screenshot of white kernel log text on black: VM map ranges, zone_init lines, scheduler messages, ending in suspend_cluster_powerdown_locked" caption="01:27. XNU's video console on QEMU raspi4b's framebuffer." >}}

Then the real work: making Apple's userland live on a kernel built for a board Apple has never seen. [docs/TVOS-BRINGUP.md](https://github.com/arkits/rpi-xnu-tvos/blob/main/docs/TVOS-BRINGUP.md) has 24 sections, one per wall. The ones I remember:

**The shared cache is 2.4 GB and the board has 2 GB.** So no RAM disk. Claude wrote an SDHCI driver, copied the decrypted volume onto a 16 GB case-sensitive HFS+ image with `ditto --nopreserveHFSCompression` (XNU can't read LZFSE without Apple's closed compression kexts), and wrote `hfs-chown.py` to rewrite file owners in the unmounted image's catalog B-tree, because anything I copied would otherwise be owned by uid 501.

**dyld couldn't map the cache.** `vm_shared_region_create` always gives 64-bit shared regions a 16K submap, and the Pi's user maps are 4K. A one-line fix in `vm_shared_region.c`.

**keybagd rebooted the machine.** It found no Secure Enclave, printed `REBOOTING INTO RECOVERY MODE` and called `reboot()`. Every boot. On BCM2711 the kernel now refuses user-space reboots and logs the caller. launchd carries on because the boot task has `AllowCrash` set.

**configd crashed setting the model to nil.** tvOS learns what it is from the device tree. `mkidentity-tv.py` lifts the root and `/product` nodes out of the IPSW's `DeviceTree.j42dap.im4p`, and the loader copies them in. To the userland, the Pi is an Apple TV HD.

**backboardd crashed on a nil path.** No personas, no data protection classes, so containermanagerd refused every client. The fix was `libtvpi`, a small dylib the kernel injects into chosen processes (`DYLD_INSERT_LIBRARIES` at exec, HakiOS's trick, since launchd strips `DYLD_*` from jobs). It started with one swizzled method in containermanagerd. It ended up in six processes and 1,084 lines.

At 03:53 the first tvOS pixels showed up:

{{< figure src="/img/rpi-xnu-tvos/bootlogo.jpg" width="640" alt="The white Apple logo centred on a black screen" caption="03:53. backboardd's boot overlay." >}}

Getting from the logo to anything else needed the hardest fix of the night.

### A frame without a GPU

There's no GPU driver, so CoreAnimation fails to set up Metal and OpenGL ES and falls back to its software renderer. HakiOS proved that works. But the screen stayed black. Every frame did `SwapBegin`, then `SwapCancel`, never `SwapEnd`.

Claude added a user-space stack trace to the kernel's framebuffer stand-in and found the cancel coming from `CA::WindowServer::IOMFBDisplay::finish_update`. On tvOS, finished frames are copied to the display through the hardware scaler. CoreAnimation looks for `AppleM2ScalerCSCDriver`, doesn't find it, and drops the frame without trying anything else.

{{< figure src="/img/rpi-xnu-tvos/framepath.svg" class="wide" alt="Flow diagram: CoreAnimation software renderer, then copy_surface which wants the M2 scaler and drops the frame, then the libtvpi patch replacing vtable slot 0xb8 with a CPU row copy, then MiniIOMobileFramebuffer scaling 1920x1080 to 1280x720, then the VideoCore framebuffer on HDMI 0." >}}

The fix lives in libtvpi. It overwrites slot `0xb8` of `CA::WindowServer::IOSurface`'s vtable with a function that locks both surfaces and copies rows on the CPU. It checks that the slot holds the 23L243 address it expects before touching it. Then it pre-fills the `dispatch_once` token and static service port inside `CA::ScalerUtil::get_io_service()`, so CoreAnimation believes a scaler exists and calls the copy at all.

The next frame was a real UIKit screen, and an unexpected one:

{{< figure src="/img/rpi-xnu-tvos/preboard-recovery.jpg" width="640" alt="tvOS Recovery Mode dialog: Your Apple TV seems to be experiencing problems, with Reset All Settings, Restore and Restart buttons" caption="04:16. PreBoard's Recovery Mode." >}}

Our test boots never shut down cleanly, so PineBoard's failed-boot counter (`Boot count:45 / Incremented boot count to 46`) kept climbing until tvOS decided the device was broken. The SD image script now deletes `BootCount` before every boot.

Then PineBoard drew one frame and froze for 15 minutes, logging `Waiting for latches to close... timed out`. Disassembling `-[PBDisplayManager wakeDisplayWithReply:]` showed it waits for the HDMI controller to report the TV is on. The Pi has no `IOAVController`, so the wake never completes. libtvpi now answers for it:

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

Even then the window server swapped a handful of frames and went quiet. Every backboardd thread sat idle in `mach_msg`. This was my favourite bug of the whole project.

{{< figure src="/img/rpi-xnu-tvos/vsync.svg" class="wide" alt="Two timelines. Apple hardware: the vsync callback's third value is the refresh period, so next refresh is t1 plus 16.7 ms, after the pending update, and CoreAnimation renders. HakiOS stand-in: the third value is a refresh count, so next refresh is t1 plus a few ticks, before the update, and CoreAnimation waits for a later refresh that never comes." >}}

`IOMFBServer::vsync_callback` treats its third argument as the refresh *period*. HakiOS's framebuffer, written for iOS, passed a refresh *count*. So CoreAnimation always believed the next refresh was a few ticks away, before any pending update, and waited for a later one. It only ever drew when the display state changed. One number in a callback, found by reading QuartzCore disassembly.

At 05:56, five hours after the first prompt:

{{< figure src="/img/rpi-xnu-tvos/home-topshelf.jpg" class="wide" alt="tvOS Home screen with a large Photos flower icon as the Top Shelf image and two apps in the row: Photos and Settings" caption="05:56. The tvOS Home screen on QEMU raspi4b, about four minutes after power-on. Setup is skipped with ForceNoBuddy, since it wants a Siri Remote to pair." >}}

### Giving it a remote

QEMU's raspi4b has no USB keyboard our kernel could drive and no Bluetooth. It does have a serial port. So keys go in there:

{{< figure src="/img/rpi-xnu-tvos/keys.svg" class="wide" alt="Flow diagram: a serial byte from tv-key.sh or a USB HID report goes to /dev/tvpi-keys, a 512-byte kernel ring with one reader, then to libtvpi inside backboardd which turns ESC [ C into HID usage 0x4f through a virtual HID service, then to tvOS where the focus moves." >}}

The kernel's console input hands each byte to `/dev/tvpi-keys` while someone holds it open. libtvpi, inside backboardd, creates two virtual HID services (a keyboard and a consumer-control device) and turns bytes into `IOHIDEventCreateKeyboardEvent` calls. tvOS treats it like a Bluetooth keyboard. `scripts/tv-key.sh right select` and Settings opens:

{{< figure src="/img/rpi-xnu-tvos/settings.jpg" class="wide" alt="tvOS Settings: an Apple TV icon on the left and a list on the right: General, Profiles and Accounts, Video and Audio, Screen Saver, AirPlay and Apple Home, Remotes and Devices, Accessibility, Apps, Network, System" caption="08:49. Settings, opened from a terminal." >}}

I asked Claude to run it in a window so I could play with it. Ten minutes later I sent this:

{{< figure src="/img/rpi-xnu-tvos/qemu-stuck.jpg" class="wide" alt="A QEMU window whose kernel log stops at 242 seconds on the line suspend_cluster_powerdown_locked calling sched_update_powered_cores to suspend powerdown" caption="\"is it still running? looks stuck\"" >}}

Claude's first guess was App Nap throttling a QEMU with a window. It said in the same breath that this wasn't confirmed, moved me to VNC and wrote "App Nap is the likely cause, not confirmed" into the README. Two hours later, while measuring boot time, it found the real cause. `IOKitInitializeTime()` waits up to 30 seconds for a real-time clock, which the Pi doesn't have, and now and then that timer never fires. Every boot was spending 30 seconds idle there anyway. Removing the wait took the boot from about 240 seconds to about 190, and that hang hasn't come back. Why a lone timer can get lost is still an open question in the notes.

### 400% CPU on an idle TV

Navigation ran at 2 or 3 frames a second. Before blaming the renderer, Claude built a little `top` into the kernel and found the idle Home screen keeping all four cores at about 397%. Almost none of it was the UI:

{{< figure src="/img/rpi-xnu-tvos/cpu.svg" class="wide" alt="Bar chart of CPU use on an idle Home screen: imagent 120 to 210 percent, parsecd 80 to 90, homed 30 to 45, SiriHeadlessService 73 plus launchd 120 and logd 34 answering it, audiomxd's Bluetooth plugin 46 plus launchd 90 for 220 lookups a second. Total about 397 percent before and 45 percent after." >}}

iMessage, Siri suggestions and HomeKit spun with no account and no network. And audiomxd's Bluetooth audio plugin looked up a service from bluetoothd, which we'd removed, about 220 times a second. That's 53,000 lookups in four minutes, each one answered and logged by launchd. Claude found that one by adding an XPC trace to libtvpi. A lean job list and moving one HAL plugin aside brought it to about 45%.

### 60 frames a second

Then I typed "continue all and optimize. aim for smooth 60 fps", and got a straight answer. 60 fps wasn't reachable by tuning. Each 1080p frame took the software renderer 300 to 400 ms under QEMU's instruction translation (TCG). The fix was to stop translating and run the guest on the M3 Pro's own cores with Hypervisor.framework (HVF).

That needed two kernel changes. Apple's M3 has Privileged Access Never and the A72 doesn't. Under HVF every exception set PAN, the first `copyin` faulted, and the kernel took the same fault forever at full CPU. Claude added a detector that reports any fault taken 1,000 times in a row, which is how it found that one. Then HVF made the SD driver's 4-byte PIO reads expensive, since each one leaves the guest. QEMU's SD model can do DMA but its capability register says it can't, so Claude patched QEMU, rebuilt it from source and gave the driver ADMA2.

{{< figure src="/img/rpi-xnu-tvos/perf.svg" class="wide" alt="Two bar charts for three configurations. Frames a second while the focus moves: TCG 2 to 3, HVF with SD by PIO 30 to 32, HVF with SD by ADMA2 57 to 60. Seconds from QEMU start to Home screen: about 190, about 6 minutes, and 94." >}}

The jump from 30 to 60 came from the SD change alone. PIO kept cores busy in the driver while the window server was drawing, so frames missed refreshes.

### Every app, and one of ours

That afternoon I opened a second Claude thread with "the current tvos build only has 2 apps. can we add more?" The Home screen's default layout names 13 apps. Two of them, TVMovies and TVShows, aren't in this IPSW, so 11 was the real target.

LaunchServices knew 7 of the 54 apps in `/Applications`. Any app with a data container needs a persona, the kernel has none, and InstalledContentLibrary quietly returned nil for each one. libtvpi now tells lsd and installd the device has no personas. PineBoard also filters apps against an Apple provisioning list it downloads, and hides FaceTime on an Apple TV HD.

{{< figure src="/img/rpi-xnu-tvos/home-apps.jpg" class="wide" alt="tvOS Home screen app grid: TV, Arcade, Photos, FaceTime, Music, Fitness, App Store, Podcasts, Search, Computers, Settings" caption="15:55. All 11 apps." >}}

Settings works. Photos and Fitness reach the iCloud sign-in. The store apps (TV, Arcade, Music, App Store) spin forever: a stack sample shows them blocked in a MIG call from AppleMediaServices' obfuscated FairPlay code, waiting on hardware that isn't there. FaceTime only wants an iPhone as its camera and gives up at once.

Then "make a simple hello world app and get it running". HelloTV is 89 lines of Objective-C, built with the stock Xcode tvOS SDK and ad-hoc signed. The kernel's AMFI stand-in treats ad-hoc code as platform code. The hard part was the icon: tvOS wants a layered image stack, not a PNG, so Claude wrote a Swift script that draws the layers and has `actool` compile the asset catalog.

{{< figure src="/img/rpi-xnu-tvos/hello-home.jpg" class="wide" alt="tvOS Home screen with a purple gradient Top Shelf reading Hello, world, and the row of apps starting with a blue Hi tile" caption="17:34. HelloTV first in the row, with its own Top Shelf image." >}}

{{< figure src="/img/rpi-xnu-tvos/hello-app.jpg" width="640" alt="HelloTV running: Hello, world, tvOS on XNU on a Raspberry Pi 4, a Press me button, and Pressed 2 times" >}}

## Night one: the real Pi

At 13:20 I'd asked for a bootable USB drive. Around 18:30 I plugged it into the Pi behind my TV. The Pi's bootloader screen flashed by, then this, for minutes:

{{< figure src="/img/rpi-xnu-tvos/pi-rainbow.jpg" width="640" alt="Photo of a TV showing the Raspberry Pi's rainbow test square: a soft gradient of purple, pink, yellow, green and blue" caption="The rainbow. The Pi firmware shows it until something asks for a screen." >}}

Everything that follows happened because QEMU had passed every build. QEMU doesn't model caches, doesn't model the firmware's handoff, doesn't model the GIC's security states, and its Cortex-A72 has instructions the real one doesn't.

{{< figure src="/img/rpi-xnu-tvos/ladder.svg" class="wide" alt="Table of ten real-hardware failures in order with cause and fix: rainbow forever from the mailbox request stuck in the D-cache; rainbow while the LED says fine from the alpha byte; still rainbow from the cable in HDMI 1; dies after Entering XNU from page tables sized for 2 GB; invalid banked GIC state from the Non-secure GIC view; cpu 1 failed to boot from cores parked at EL2; cpu 1 failed to boot again from missing cache cleans; darwin# but no tvOS from no USB storage driver; launchd signal 4 from missing AES and SHA; Home screen at 20 to 45 fps from the 600 MHz clock." >}}

### Debugging with a phone camera

I had no serial cable. All Claude could see was what I described or filmed. So it turned the Pi's green activity LED into a debugger. Each new loader blinked a different pattern, and each message came with a table of what each pattern meant.

The first try was blink codes for "running", "firmware refused" and "crashed". I reported "both red and green are steady on". Too ambiguous: the firmware can leave that LED on too. Then three quick flashes at start. I said it "blinked a few times and now is steady on", which the firmware's own disk activity also looks like. Then five slow blinks, a pattern the firmware never makes, followed by numbered groups of blinks for each step of the screen request.

I filmed it. Claude read the LED off the video, frame by frame:

{{< figure src="/img/rpi-xnu-tvos/led.svg" class="wide" alt="LED timeline read from a phone video: five slow blinks at 11 to 16 seconds, groups of one to three at 17 to 23 seconds, a 0.4 second firmware reply, four blinks at 25 to 27 seconds when the screen was granted, five to seven blinks at 29 to 41 seconds, then steady on. Verdict: the loader got its screen, but the cable was in HDMI 1." >}}

The loader was fine. It had found two real bugs along the way. The mailbox request sat in the CPU's data cache where the VideoCore firmware couldn't read it. And the Pi's display hardware treats a zero alpha byte as transparent, which XNU and tvOS both write, so the screen was there but invisible behind the rainbow (`framebuffer_ignore_alpha=1`). But the picture still didn't show, and Claude worked out why from a still frame of my first video. My micro-HDMI cable was in HDMI 1. The firmware puts the framebuffer on HDMI 0.

I moved the cable. The firmware screen came up fine:

{{< figure src="/img/rpi-xnu-tvos/pi-bootloader.jpg" class="wide" alt="The Raspberry Pi 4 bootloader status screen on a TV: Raspberry Pi 4 4GB, bootloader c305221a Sep 3 2020, boot mode USB-MSD, SD card not detected, volume RPIBOOT, Read config.txt, Read start4.elf" >}}

And then the loader's own text. I typed "Progress!!!":

{{< figure src="/img/rpi-xnu-tvos/pi-loader.jpg" class="wide" alt="Photo of a TV with a dark blue background and white loader text: RAM ranges, the boot bank and the VideoCore hole, the framebuffer address, ENTROPY seed PASS: RNG200, 256 bytes, and Entering XNU at EL1" caption="21:21. The loader on real hardware: memory map, framebuffer, hardware RNG, and the jump into XNU." >}}

### Five more bugs

Nothing came after `Entering XNU at EL1`. Claude added three blinks at XNU's first instruction and an early text mirror. The blinks came, the text didn't. So it made QEMU emulate a 4 GB Pi 4 (board revision `0xc03114`, `-m 4G`) and got the same hang. XNU's bootstrap page tables had room for 2 GB of memory, and the loader gave it 3.

Next photo: `BCM2711: invalid banked GIC state on CPU 0`. QEMU's GIC has no security states. The real Pi's firmware starts the kernel in the Non-secure world, where the group registers read as zero and ignore writes. Claude added an opt-in switch to QEMU (`RPX_GIC_SECURITY=1`) to start XNU the way the firmware does, reproduced the exact panic, then fixed the check.

Next: the kernel log ran, the screen went black, the Pi rebooted. Claude put a yellow-on-red trace line on the second-to-last row of the screen and held each label for 0.7 seconds so my phone camera could catch it:

{{< figure src="/img/rpi-xnu-tvos/pi-vcattach.jpg" class="wide" alt="Photo of a TV with XNU's kernel log in white on blue: zone_init lines, scheduler and logging setup, and a red bar at the bottom reading init_iokit: vcattach returned" caption="The console handoff worked. Whatever reset the board came after it." >}}

After two more rounds, with the serial output mirrored back onto the screen, the last line before the reset was:

```text
panic(cpu 0 caller …): cpu 1 failed to boot for the first time, waited 1 seconds  @processor.c:1068
```

The Pi's firmware parks cores 1 to 3 in its own loop at EL2. XNU's start-up code only works at EL1. In QEMU every core starts in our loader, which drops it to EL1 first, so this never came up. Claude changed the loader to pull the cores into its own loop at boot. The Pi still panicked. Same message.

### "STOP WASTING MY TIME"

It was 23:30 and I'd been carrying a USB stick between the Mac and the Pi for five hours. I typed this:

> STOP WASTING MY TIME TRYING TO TRY RANDOM THINGS. THIS VERY ANNOYING -- FIGUIRE OUT WHY THIS IS NOT HAPPENING IN QEMU. RESEARCH ONLINE FOR BETTER RASPBERRY PI EMULATORS. COME BACK WHEN YOU ACTUALLY HAVE SOMETHING USEFUL TO TEST

At the same time I opened Codex and gave it the repo, my Claude thread and the latest boot video:

> Can you go through this codebase and my logs with Claude. I'm trying to get XNU tvOS on Raspberry Pi. It works on qemu but not on real hardware.

Codex found the panic at 20.9 seconds into the video. It set `VPIDR_EL2`/`VMPIDR_EL2` before dropping cores to EL1, and added a fallback that boots on CPU 0 alone if a core doesn't answer. Both went into the image that eventually worked. Codex also handed a read-only review to a Claude agent, which came back with its own ranked list of suspects.

Meanwhile the main Claude thread did what I'd asked. It sent research agents out to Arm FVP, gem5, Renode, Corellium and Simics. None of them emulates a Pi 4 and also models caches. FVP models caches on a different board, and gem5's cache model would have hidden this exact bug. So Claude wrote its own: `tools/cachecheck`, a 483-line QEMU TCG plugin that keeps a write-back cache per 8-byte word, honours `DC CVAC`/`CIVAC`/`CVAU`/`IVAC`/`ZVA` and set/way cleans, and reports any MMU-off read or instruction fetch that would see stale RAM.

{{< figure src="/img/rpi-xnu-tvos/cache.svg" class="wide" alt="Diagram: CPU 0 with caches on writes start-up data into its D-cache, the line is never cleaned because flush_dcache was empty, RAM keeps the old value, and CPU 1 with its MMU and caches off reads RAM directly, gets the old value and never comes up." >}}

On the kernel I'd just booted, cachecheck flagged 51 stale reads during CPU start-up, starting at the reset vector's first data loads. On the fixed kernel it flagged none. The bug: the BCM2711 board header defined `__ARM_COHERENT_IO__`, which turns `flush_dcache()` into an empty function. Apple's chips keep MMU-off reads coherent, so XNU can skip the clean. The Cortex-A72 can't. tansanrao's Pi 5 port already had the extra cleans; the Pi 4 config didn't.

That exchange also left a memory file in the project that Claude reads at the start of every session:

> Don't hand the user a Pi 4 image to try unless the fix has been shown to work in a test that can reproduce the failure. Plain QEMU passing proves nothing for real-hardware-only bugs (caches, EL2/firmware state, GIC security).

At 00:19 the Pi booted XNU on all four cores to `init: startup PASS`. Then I asked "its not booting the launcher??? whats next", and Codex pointed out the obvious. The tvOS root needed a microSD card. I didn't have one. Could it all go on the USB stick?

About a quarter of an hour after I asked, Codex had a USB mass-storage driver for XNU. It's xHCI bulk-only SCSI on the VL805, with an MBR that has a fixed signature (`RPUX`), a FAT32 boot partition and a 16 GiB HFSX root at LBA 524288. The driver checks the volume header before it allows writes. Codex tested it with a QEMU patch that adds a system-bus xHCI at the VL805's address, and booted tvOS to the Home screen from a virtual USB stick. It also warned me my Mac had 3.4 GiB of disk left because Claude was building another 16 GB image next to it. I spent the next few minutes in another Claude thread deleting 23 GB of old snapshots.

Then I went to sleep.

## Day two: the Home screen

At 16:32 I plugged in a 64 GB SanDisk stick. Claude imaged it. The Pi read the stick, mounted tvOS, started launchd, and went black:

{{< figure src="/img/rpi-xnu-tvos/pi-launchd-sigill.jpg" class="wide" alt="Photo of a TV showing kernel text on blue: NVRAM setup, root SuperSpeed port 3, root HFSX at LBA 524288, mounted tvOS, loading /sbin/launchd, sandbox and FairPlay messages, both CPUs registered" caption="16:57. Codex's USB driver worked on the first try. launchd did not." >}}

My serial cable had arrived, so we finally had a log. It showed nothing at first. Claude looked at a photo of my wiring and spotted that white (the adapter's RX) and green (TX) were swapped, and that the red 5 V wire was connected to a Pi that already had its own supply.

{{< figure src="/img/rpi-xnu-tvos/pi-serial.jpg" width="480" alt="Close-up of a Raspberry Pi 4 in a black case, with red, black, green and white jumper wires from a USB serial cable on the GPIO header" caption="Claude read the wiring off this photo: green and white swapped, and the red 5 V wire connected." >}}

The panic was `launchd ended by signal 4`. The instruction at the fault was `0x4e284841`: `AESE`.

Remember the check from the first hour, zero ARMv8.1+ instructions? Correct, and beside the point. AES and SHA are ARMv8.0 instructions, in the optional Cryptography Extension. Every Apple chip has it. The Pi 4's BCM2711 was built without it (`ID_AA64ISAR0_EL1` = `0x10000`: CRC32 only). QEMU's `cortex-a72` model has it, which is why every QEMU run passed. tvOS's corecrypto runs `AESE` without checking first.

This time the order of work followed the memory file. First a QEMU patch (`qemu-a72-nocrypto.patch`) that reports the Pi's real ID registers. With it, the unchanged kernel reproduced the hardware panic exactly. Then an emulator in the kernel's undefined-instruction handler for the 16 missing instructions (AESE, AESD, AESMC, AESIMC, the SHA1 and SHA256 families, 64-bit PMULL), plus a test that runs each one 20,000 times with random inputs against the Mac's real crypto hardware. Then the Pi.

{{< figure src="/img/rpi-xnu-tvos/pi-apple-logo.jpg" width="640" alt="Photo of a TV showing the white Apple logo on black, with a small yellow lightning bolt in the top right corner" caption="17:19. \"It's booting…. There is a yellow lighting icon on the right?\" The bolt is the Pi firmware's under-voltage warning." >}}

At 17:23 I sent the photo at the top of this post with "Success!!!". Claude sent a Right key over the serial cable and the focus moved from Hi to TV.

### A remote, and a clock

Typing keys into a terminal isn't a TV experience, so: "add usb keyboard support". On the Pi 4, a low-speed keyboard sits behind the VL805's built-in USB 2.0 hub, so the driver has to set up the hub's transaction translator. QEMU's hub doesn't have one, so that path got its first test on the Pi. It worked the first time.

My keyboard turned out to be a 2.4 GHz air-mouse remote, a Nordic `1915:1025` receiver that isn't a boot keyboard. It sends four reports by report ID: consumer keys, keyboard, mouse and system control. Claude had me plug it into the Mac, recorded every button with a little HID capture tool, and wrote a report-descriptor parser that's tested on the host under ASan and UBSan against 200,000 random descriptors. Back is a consumer key (AC Back), and it's Menu now.

{{< figure src="/img/rpi-xnu-tvos/pi-remote-home.jpg" class="wide" alt="Photo of a hand holding a black air-mouse remote in front of a TV showing the tvOS Home screen with the Apple TV wordmark and the app row" >}}

{{< figure src="/img/rpi-xnu-tvos/pi-remote-hello.jpg" class="wide" alt="Photo of the TV running HelloTV: Hello, world, tvOS on XNU on a Raspberry Pi 4, a Press me button, and Pressed 5 times, with the remote in the foreground" caption="18:21. \"amazing! it works. but the performance isnt good\"" >}}

It was slow. Opening an app took seconds. The kernel got a `pi:` line on the serial log every 10 seconds with the clock, throttle flags, temperature and crypto traps a second. Two things showed up.

{{< figure src="/img/rpi-xnu-tvos/piperf.svg" class="wide" alt="Left: crypto traps a second at peak in QEMU, 409 thousand with one trap per instruction and 85 thousand when batched. Right: the Pi's ARM clock, 1500 MHz for the first minute then 600 MHz before the fix, and 1500 MHz throughout after it." >}}

Emulated AES cost one kernel trap per instruction, up to 409,000 traps a second in QEMU while the UI came up. Optimized AES code issues these instructions back to back, so the handler now keeps going through the run of crypto and plain SIMD instructions that follow, up to 256 per trap. On the Pi it's a few hundred traps a second once booted.

The bigger one: the Pi firmware runs the ARM at 1500 MHz for about a minute after power-on, then drops to 600 MHz and waits for the OS to ask for more. Linux's cpufreq asks. We didn't. Throttle flags were zero and the board was at 45 °C, so it wasn't power or heat. One mailbox call later (`SET_CLOCK_RATE`, clock 3) the log says `pi: ARM clock set to 1500 MHz: ok` and stays there. Even at 600 MHz the Pi drew 20 to 45 frames a second while the focus moved. Opening apps was where the clock hurt.

## Where it stands

At 18:43 I typed "still slow! why not add gpu support!", and at 18:48 "yes start the GPU work. aim for 4k 60fps". Claude's answer was honest about the size of it. QEMU doesn't emulate the VideoCore VI, so every GPU step can only be proved on the board. The plan is OpenGL ES rather than Metal, because tvOS 26 still ships `OpenGLES.framework` and HakiOS has done the same on a Qualcomm GPU. That thread is running as I write this. We'll see.

Some numbers, as of tonight:

- **40 commits** in [rpi-xnu-tvos](https://github.com/arkits/rpi-xnu-tvos), plus **31 kernel commits** on [arkits/xnu](https://github.com/arkits/xnu/tree/rpi4-tvos) touching 103 files and adding 16,752 lines. A good share of those lines are HakiOS's stand-ins.
- About **2,100 tool calls** in the main Claude thread, which ran out of context and was compacted ten times.
- Seven Claude sessions and two Codex sessions. Two of the Claude sessions were agents started by other agents: the emulator research for the main Claude thread, and the CPU-bug review for Codex. The other Codex session is a side experiment that runs PineBoard, HeadBoard and backboardd as Mac processes on Xcode's tvOS simulator runtime.
- **24 sections** in the bring-up notebook. It's the most useful artifact in the repo, because every compaction threw away context and the notebook didn't.
- About **20 phone videos and photos** of my TV.

What still doesn't work: Setup, which waits for a Siri Remote over Bluetooth. Any store app, which waits on FairPlay. Networking on the real Pi, which runs on a virtio card that only exists in my patched QEMU. And smoothness, until the GPU work lands.

{{< figure src="/img/rpi-xnu-tvos/input-focus-settings.jpg" width="640" alt="tvOS Home screen with Settings focused, its gear icon large as the Top Shelf image" >}}

A few things I'll do differently next time.

**Make the emulator lie less before touching hardware.** Every real-hardware bug here was QEMU being kinder than the board: caches, the firmware's EL2 handoff, the GIC's security view, 4 GB of RAM, missing crypto instructions. Every fix that went well started with a QEMU patch that reproduced the panic first. The ones that went badly were guesses sent straight to the USB stick.

**Buy the serial cable first.** The LED and phone-camera debugging was clever. It also cost me five hours of plugging a stick in and out of two machines.

**A second agent with no stake is worth it.** Codex didn't solve the CPU bug alone, but reading the Claude thread cold it found the panic in my video in minutes. Then it wrote the USB driver that got tvOS onto the board while I slept.

The first prompt said someone had zsh on a Pi and someone had tvOS on a Mi Box. Now both are on the Pi under my TV, and it says Hello, world.
