+++
title = "Triple Base64: How to Peel It, and Why It All Turns Into Vm0w"
date = "2025-11-29"
thumbnail = "/img/triple-base64/converge.svg"
images = ["/img/triple-base64/og.png"]
author = "Archit"
description = "What stacking Base64 does to a string, why every stack drifts toward the same prefix, and a Node.js decoder that knows when to stop. Tested against all 235,976 words in the system dictionary."
tags = ["security", "base64", "javascript", "nodejs"]
+++

Here is `"Hello world"`, Base64-encoded three times in a row:

```text
VTBkV2MySkhPR2RrTWpsNVlrZFJQUT09
```

Because Base64 output is ordinary ASCII text, nothing stops someone from feeding a Base64 string right back into Base64 again (and again). Attackers and CTF authors do this all the time as cheap obfuscation: a naive log rule grepping for `powershell` or `rm -rf` sees harmless alphanumeric text after one pass of Base64, while a scanner that only decodes a single layer just uncovers another blob of Base64 underneath.

This post walks through what Base64 actually does at the bit level, how fast repeated encoding bloats payload size, a neat mathematical quirk where *every* stacked Base64 string eventually converges on the exact same `Vm0w...` prefix, and how to write a recursive Node.js decoder that peels off wrapper layers without accidentally corrupting the plaintext inside.

> **A correction.** An earlier version of this post from November 2025 printed inaccurate double- and triple-encoded examples, and its recursive decoder mangled almost any plaintext that didn't happen to contain a space. Every snippet and benchmark number below has been verified directly on Node 26.

## Three bytes in, four characters out

Under the hood, Base64 consumes input three bytes (24 bits) at a time, slices those 24 bits into four 6-bit integers (`0` through `63`), and maps each 6-bit value onto a printable 64-character alphabet (`A–Z`, `a–z`, `0–9`, `+`, `/`):

{{< figure src="/img/triple-base64/bits.svg" class="wide" alt="The bytes H, e and l, 0x48 0x65 0x6C, written as 24 bits, regrouped into four groups of six bits with values 18, 6, 21 and 44, which map to the characters S, G, V and s" >}}

Whenever the input length isn't a neat multiple of three bytes, Base64 pads the final four-character block with `=` signs: one leftover byte produces two Base64 characters plus `==`, and two leftover bytes produce three characters plus `=`. Because `"Hello world"` is 11 bytes long (three full 3-byte triplets plus 2 trailing bytes), a single encode ends in one `=`:

```javascript
const encode = (s) => Buffer.from(s).toString("base64");
const decode = (b) => Buffer.from(b, "base64").toString("utf-8");

encode("Hello world");        // 'SGVsbG8gd29ybGQ='
decode("SGVsbG8gd29ybGQ=");   // 'Hello world'
```

It almost goes without saying, yet bears repeating whenever Base64 shows up in security discussions: Base64 is an encoding, not encryption. There is no secret key; anyone holding the encoded string already holds the data.

## Every layer inflates the string by roughly a third

Trading every 3 input bytes for 4 output characters means each additional Base64 pass grows the string by at least 33% (plus padding overhead at the tail):

```javascript
let s = "Hello world";
for (let i = 1; i <= 3; i++) {
  s = encode(s);
  console.log(i, s);
}
// 1 SGVsbG8gd29ybGQ=
// 2 U0dWc2JHOGdkMjl5YkdRPQ==
// 3 VTBkV2MySkhPR2RrTWpsNVlrZFJQUT09
```

{{< figure src="/img/triple-base64/growth.svg" class="wide" alt="Bar chart of the length of Hello world after 0 to 12 layers of Base64: 11, 16, 24, 32, 44, 60, 80, 108, 144, 192, 256, 344, 460. Layer 3, triple, is highlighted at 32." >}}

Compound growth makes deep Base64 nesting conspicuously bulky. Wrapping an 11-byte phrase ten times balloons it to 256 characters, and ten layers around a 1 KB shell script swells to roughly 18 KB. Spotting an unexpectedly massive Base64 string sitting inside a parameter that normally carries a short token is often your first clue that something has been wrapped multiple times.

## Why every deeply encoded string starts with `Vm0w`

While testing my decoder on random inputs, I noticed something surprising: encode *any* non-empty string enough times, and its prefix always converges toward `Vm0wd2Qy...`. Keep adding layers, and the identical shared prefix grows longer and longer:

{{< figure src="/img/triple-base64/converge.svg" class="wide" alt="Table of four inputs, Hello world, rm -rf /tmp/x, a, and password, encoded eleven times. By layer 3 or 4 each starts with V, by layer 7 with Vm0, and by layer 11 with Vm0wd2Qy. The matching prefix is highlighted." >}}

You can see why by tracing the very first byte across rounds. Any character from the Base64 alphabet has an ASCII byte value between `43` (`'+'`) and `122` (`'z'`). When Base64 encodes that string again, the very first output character comes from the top 6 bits of the first ASCII byte, which is just integer division by 4 (`byte >> 2`). Watch how fast dividing by 4 and looking up the resulting Base64 character squeezes the possible range of the leading character:

1. After 1 encode, any input byte (`0..255`) maps to some Base64 character (ASCII `43..122`).
2. After 2 encodes, `43..122` shifted right by 2 lands in Base64 indices `10..30` (`'K'` through `'e'`, ASCII `75..101`).
3. After 3 encodes, `75..101` shifted right by 2 lands in indices `18..25` (`'S'` through `'Z'`, ASCII `83..90`).
4. After 4 encodes, `83..90` shifted right by 2 *always* equals `20` or `21` (and `20`, `'U'` = ASCII `85`, gives `85 >> 2 = 21` on the very next pass).

Index `21` in the Base64 alphabet is **`'V'`** (`0x56`, binary `01010110`). Its top six bits are `010101` (`21`), so once `'V'` reaches position zero, it stays `'V'` forever!

Once that leading `'V'` locks in, its leftover bottom two bits are fixed at `10`, which begin squeezing the *second* output character the exact same way. Paired with `'m'` (`0x6D`, binary `01101101`, top four bits `0110`), those two leftover bits form `100110` (`38`), which maps right back to `'m'`. Each additional pass locks a fraction of a bit deeper into the prefix, pulling every input string toward Base64's unique fixed-point prefix:

```text
Vm0wd2QyUXlVWGxWV0d4V1YwZDRWMVl3WkRSV01WbDNXa1JTVjAxV2JETlhhMUpU...
```

Encode that string once more, and the output begins with that exact same string. To verify how quickly real words converge, I tested every single entry in macOS's `/usr/share/dict/words` (all 235,976 of them):

| Converged prefix | Guaranteed across all 235,976 words after |
| --- | --- |
| `V` | 4 layers |
| `Vm0w` | 9 layers |
| `Vm0wd2Qy` | 11 layers |
| `Vm0wd2QyUXlVWGxW` | 14 layers |

From a defensive standpoint, `Vm0w` is a remarkably handy canary to grep logs for: almost nothing legitimate starts with nine-deep nested Base64.

## Why naive recursive decoders chew up the plaintext

The tempting way to unwrap nested Base64 is a five-line `while` loop: check a Base64 regex, decode, and repeat until the regex stops matching. That was what my original 2025 post did:

```javascript
const isBase64 = (str) => str.length > 0 && /^[A-Za-z0-9+/]*={0,2}$/.test(str);

const recursiveDecode = (str) => {
  if (isBase64(str)) {
    const decoded = Buffer.from(str, "base64").toString("utf-8");
    if (decoded === str) return decoded;
    return recursiveDecode(decoded);
  }
  return str;
};
```

On `"Hello world"`, that function looks like it works, purely because `"Hello world"` happens to contain a space character (`' '`), which isn't in the Base64 alphabet and forces the regex to stop! Hand that exact same function a single-word secret with no spaces or punctuation, and it blasts straight past the plaintext and decodes the word itself into binary garbage:

```javascript
recursiveDecode(encode(encode(encode("password")))); // '��,�'
recursiveDecode(encode(encode(encode("admin"))));    // 'i٢'
```

Notice that `if (decoded === str)` never saves you either: Base64 decoding shrinks input length by roughly a quarter, so a non-empty decoded string can never equal its input.

Node's built-in Base64 parser makes lazy detection even more treacherous because `Buffer.from(str, "base64")` is silently permissive. Rather than throwing an exception on illegal characters or bad padding, Node simply strips out unrecognized bytes and decodes whatever remains:

```javascript
decode("SGVsbG8gd29ybGQ=!!!"); // 'Hello world'
decode("SGVs bG8g");           // 'Hello '
decode("@@@@");                // ''
```

Because `Buffer.from` never throws on malformed Base64, you cannot rely on `try / catch` around decoding as a stopping condition.

## Asking three stricter questions before peeling a layer

To stop cleanly at the real payload, we need to validate *both* the outer string's exact Base64 structure and whether the resulting bytes actually look like human/machine text before committing to another pass:

{{< figure src="/img/triple-base64/checks.svg" class="wide" alt="Flow diagram. The current layer goes through three checks: Base64 shape, bytes decode as text, and no control characters. Yes to all three loops back with the decoded text as the next layer. No to any check stops and returns every layer from outermost to innermost." >}}

```javascript
const SHAPE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const utf8 = new TextDecoder("utf-8", { fatal: true });

function asText(bytes) {
  // PowerShell's -EncodedCommand uses UTF-16LE, where every odd ASCII byte is 0x00
  const utf16 = bytes.length % 2 === 0 && bytes.every((b, i) => i % 2 === 0 || b === 0);
  if (utf16) return bytes.toString("utf16le");
  try {
    return utf8.decode(bytes);
  } catch {
    return null; // invalid UTF-8 byte sequence -> not valid text
  }
}

export function peelOnce(s) {
  if (s.length < 4 || !SHAPE.test(s)) return null;
  const text = asText(Buffer.from(s, "base64"));
  if (text === null || CONTROL.test(text)) return null;
  return text;
}

export function peel(s, max = 64) {
  const layers = [s];
  while (layers.length <= max) {
    const next = peelOnce(layers.at(-1));
    if (next === null) break;
    layers.push(next);
  }
  return layers;
}
```

Each of those three checks plugs a specific failure mode, as we can see by testing them against all 235,976 words in `/usr/share/dict/words`:

1. **Strict 4-character block framing (`SHAPE`).** Genuine Base64 always comes in multiples of 4 characters, with `=` padding allowed only in the final one or two positions. Enforcing 4-char framing immediately protects three-quarters of the English dictionary (such as 5-letter `"admin"`), leaving 59,334 words whose lengths happen to be multiples of 4 (like `"test"` or `"password"`).
2. **Fatal UTF-8 validation (`TextDecoder` with `fatal: true`).** Unlike `Buffer.toString("utf-8")`, which quietly replaces illegal byte sequences with ``, fatal `TextDecoder` throws on invalid UTF-8. Decoding `"test"` as Base64 yields raw bytes `B5 EB 2D`, which isn't legal UTF-8. That check rescues **58,618** of the remaining 59,334 four-multiple words!
3. **Rejecting non-whitespace ASCII control codes (`CONTROL`).** Occasionally, random decoded bytes form valid UTF-8 by coincidence while containing NULs or terminal control characters (`0x00–0x1F`, excluding tabs and newlines) that never appear in normal plaintext. Blocking control characters catches another **226** words.

Just as importantly, `peel()` returns the entire array of intermediate layers from outermost wrapper to innermost string rather than discarding everything except the final step. Whenever an edge case is genuinely ambiguous, showing a human analyst every peeled layer beats guessing silently:

```javascript
peel("VTBkV2MySkhPR2RrTWpsNVlrZFJQUT09");
// [ 'VTBkV2MySkhPR2RrTWpsNVlrZFJQUT09',
//   'U0dWc2JHOGdkMjl5YkdRPQ==',
//   'SGVsbG8gd29ybGQ=',
//   'Hello world' ]

peel(encode(encode(encode("password"))));
// [ 'WTBkR2VtTXpaSFpqYlZFOQ==', 'Y0dGemMzZHZjbVE9', 'cGFzc3dvcmQ=', 'password' ]
```

## Benchmarking against all 235,976 dictionary words

To measure false-overdecode rates across real vocabulary, I triple-encoded all 235,976 system dictionary words and ran both decoders over every single one:

{{< figure src="/img/triple-base64/wordlist.svg" class="wide" alt="Bar chart. Out of 235,976 words encoded three times, the old decoder returned 235,974 wrong. peel returned 490 wrong, and 181 wrong when it only accepts printable ASCII." >}}

The naive regex decoder corrupted **235,974 out of 235,976** words, getting literally *two* entries right (`Jean-Christophe` and `Jean-Pierre`), and only because their hyphens broke the regex!

By contrast, `peel()` stops on the exact plaintext word for 99.8% of the dictionary, over-decoding just 490 words (roughly 1 in 500). Those 490 survivors are words like `"acid"`, whose length is a multiple of 4 and whose Base64 decoding (`69 C8 9D`) happens to form a completely valid, printable two-character UTF-8 string (`"iȝ"`). From raw byte inspection alone, no deterministic algorithm can prove the sender meant `"acid"` rather than `"iȝ"`, which is why returning the full array of layers (`[..., "acid", "iȝ"]`) makes the right answer obvious at a glance. (If you know your payloads are strictly printable ASCII, tightening `CONTROL` to `/[^\t\n\r\x20-\x7E]/` cuts false over-decodes down to 181 words, at the cost of stopping one layer early on accented text or emoji.)

## Handling PowerShell `-EncodedCommand` and real-world variants

You may have noticed the `utf16` check sitting at the top of `asText()`. That branch exists specifically for Windows incident response: `powershell.exe -EncodedCommand` expects Base64-encoded **UTF-16LE** text, where every ASCII character is followed by a `0x00` high byte (producing telltale alternating `'A'` characters in Base64):

```javascript
encode("Write-Output hello");
// 'V3JpdGUtT3V0cHV0IGhlbGxv'

Buffer.from("Write-Output hello", "utf16le").toString("base64");
// 'VwByAGkAdABlAC0ATwB1AHQAcAB1AHQAIABoAGUAbABsAG8A'
```

Without recognizing even-indexed UTF-16LE NUL bytes, `CONTROL` would reject those `0x00` bytes and halt one layer too early on `VwBy...`. With that check in place, a PowerShell UTF-16LE payload wrapped inside multiple outer layers of standard UTF-8 Base64 unwraps cleanly all the way down to the readable command:

```javascript
const ps = Buffer.from("Write-Output hello", "utf16le").toString("base64");
peel(encode(encode(ps)));
// [ 'Vm5kQ2VVRkhhMEZrUVVKc1FVTXdRVlIzUWpGQlNGRkJZMEZD...',
//   'VndCeUFHa0FkQUJsQUMwQVR3QjFBSFFBY0FCMUFIUUFJQUJvQUdVQWJBQnNBRzhB',
//   'VwByAGkAdABlAC0ATwB1AHQAcAB1AHQAIABoAGUAbABsAG8A',
//   'Write-Output hello' ]
```

(Notice that outer layer already begins with `Vm` after just three passes!)

Two common real-world cousins intentionally fall outside this helper's scope:

- **URL-safe Base64 (`base64url`)**, used in JWTs and query strings, swaps `+` and `/` for `-` and `_` and frequently omits trailing `=` padding. Supporting it only requires pairing `Buffer.from(s, "base64url")` with an unpadded `base64url` shape regex.
- **Compressed binary payloads** (such as `gzip` + Base64) decode to raw binary headers like `1F 8B`, fail the fatal UTF-8 text check, and stop immediately, which is exactly where a Base64 peeler *should* stop before handing the bytes off to `zlib`.

## Key takeaways

- **Base64 maps 3 bytes to 4 characters**, inflating payload size by ~33% on every nested pass, so deeply stacked blobs stick out quickly by length alone.
- **Repeated Base64 converges on `Vm0wd2Qy...`**, making `Vm0w` at the start of a field a strong indicator of multi-layer encoding.
- **Loose character-set regexes eat single-word payloads alive**, because a quarter of English words satisfy strict 4-character Base64 framing and almost all words match unframed alphanumeric checks.
- **Validate 4-byte framing, enforce fatal UTF-8 (plus UTF-16LE for PowerShell), block control characters, and return every intermediate layer** so a human never loses the real payload on an unlucky four-letter word.
