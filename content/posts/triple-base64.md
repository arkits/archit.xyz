+++
title = "Triple Base64: How to Peel It, and Why It All Turns Into Vm0w"
date = "2025-11-29"
thumbnail = "/img/triple-base64/converge.svg"
author = "Archit"
description = "What stacking Base64 does to a string, why every stack drifts toward the same prefix, and a Node.js decoder that knows when to stop. Tested against all 235,976 words in the system dictionary."
tags = ["security", "base64", "javascript", "nodejs"]
+++

This is "Hello world", Base64-encoded three times:

```text
VTBkV2MySkhPR2RrTWpsNVlrZFJQUT09
```

Base64 output is plain text, so nothing stops you from encoding it again, and again. People do this to hide things. A filter looking for `powershell` or `rm -rf` sees nothing in one layer of Base64. A filter that decodes once finds more Base64.

This post covers what Base64 does to the bytes, what stacking it does to length, a pattern I didn't expect where every stack drifts toward the same few characters, and a decoder that peels layers off without chewing into the payload.

> **A correction.** The first version of this post, from November 2025, printed the wrong double- and triple-encoded strings, and its decoder broke on almost any input that wasn't "Hello world". Every output below was run before it went in, on Node 26.

## Three bytes in, four characters out

Base64 reads its input three bytes at a time. Three bytes are 24 bits. It cuts those into four 6-bit numbers, each between 0 and 63, and looks each one up in a 64-character alphabet.

{{< figure src="/img/triple-base64/bits.svg" class="wide" alt="The bytes H, e and l, 0x48 0x65 0x6C, written as 24 bits, regrouped into four groups of six bits with values 18, 6, 21 and 44, which map to the characters S, G, V and s" >}}

When the input runs out in the middle of a group, Base64 pads the output. One leftover byte becomes two characters plus `==`. Two leftover bytes become three characters plus `=`. "Hello world" is 11 bytes, three full groups and two left over, so it ends in a single `=`:

```javascript
const encode = (s) => Buffer.from(s).toString("base64");
const decode = (b) => Buffer.from(b, "base64").toString("utf-8");

encode("Hello world"); // 'SGVsbG8gd29ybGQ='
decode("SGVsbG8gd29ybGQ="); // 'Hello world'
```

None of this is encryption. There is no key. Anyone with the string has the data.

## Each layer adds a third

Four characters out for every three bytes in means each layer is about a third longer than the last, plus padding:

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

Growth is the cost of hiding something this way. Ten layers turn an 11-byte message into 256 characters, and a 1 KB script into about 18 KB. If you see a suspiciously long blob of Base64 where a short value should be, that alone is worth a look.

## Every string ends up at Vm0w

This turned up while testing the decoder. Encode any string enough times and it starts with `Vm0wd2Qy`. Keep going and the shared start grows.

{{< figure src="/img/triple-base64/converge.svg" class="wide" alt="Table of four inputs, Hello world, rm -rf /tmp/x, a, and password, encoded eleven times. By layer 3 or 4 each starts with V, by layer 7 with Vm0, and by layer 11 with Vm0wd2Qy. The matching prefix is highlighted." >}}

The reason fits in one byte. `V` is `0x56`, which is `01010110` in binary. Its top six bits are `010101`, which is 21, and character 21 of the Base64 alphabet is `V`. So any string that starts with `V` still starts with `V` after another layer.

The next character works the same way. The two bits left over from `V` are `10`. If the next byte is `m`, `0x6D`, its top four bits are `0110`. Together that's `100110`, which is 38, which is `m`. So `Vm` stays `Vm`. Each layer locks in a few more characters, and the string drifts toward a fixed point that starts like this:

```text
Vm0wd2QyUXlVWGxWV0d4V1YwZDRWMVl3WkRSV01WbDNXa1JTVjAxV2JETlhhMUpU...
```

Base64 of that string starts with that string. I checked how fast real input gets there by running every word in macOS's `/usr/share/dict/words`, 235,976 of them:

| Prefix | Every word has it after |
| --- | --- |
| `V` | 4 layers |
| `Vm0w` | 9 layers |
| `Vm0wd2Qy` | 11 layers |
| `Vm0wd2QyUXlVWGxW` | 14 layers |

So if a blob starts with `Vm0w`, someone has probably wrapped it many times over. It's a good string to search logs for.

## The decoder that eats everything

The obvious way to unwrap layers is a loop: if it looks like Base64, decode it and try again. The first version of this post did exactly that:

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

It unwraps the triple-encoded "Hello world" correctly. The space in "Hello world" is the only reason. That regex accepts any run of letters and digits, of any length, so when the decoder reaches a payload with no spaces it decodes that too:

```javascript
recursiveDecode(encode(encode(encode("password")))); // '��,�'
recursiveDecode(encode(encode(encode("admin")))); // 'i٢'
```

The `decoded === str` check doesn't help. Decoding always makes a string shorter, so it can never equal its input.

Node makes this worse by being forgiving. `Buffer.from(s, "base64")` skips characters it doesn't understand and returns whatever it managed, so a decode almost never fails:

```javascript
decode("SGVsbG8gd29ybGQ=!!!"); // 'Hello world'
decode("SGVs bG8g"); // 'Hello '
decode("@@@@"); // ''
```

A decoder can't use "did the decode throw?" as its stop signal, because it never throws.

## Three questions before every layer

The fix is to ask harder questions before each layer and stop at the first no.

{{< figure src="/img/triple-base64/checks.svg" class="wide" alt="Flow diagram. The current layer goes through three checks: Base64 shape, bytes decode as text, and no control characters. Yes to all three loops back with the decoded text as the next layer. No to any check stops and returns every layer from outermost to innermost." >}}

```javascript
const SHAPE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const CONTROL = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const utf8 = new TextDecoder("utf-8", { fatal: true });

function asText(bytes) {
  // PowerShell's -EncodedCommand is UTF-16LE: every second byte is 0
  const utf16 = bytes.length % 2 === 0 && bytes.every((b, i) => i % 2 === 0 || b === 0);
  if (utf16) return bytes.toString("utf16le");
  try {
    return utf8.decode(bytes);
  } catch {
    return null; // not valid UTF-8, so not text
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

Each check closes one of the holes above:

1. **Shape.** Real Base64 comes in blocks of four, with `=` only at the very end. That rules out three-quarters of the dictionary. The other 59,334 words still pass.
2. **Text.** `TextDecoder` with `fatal: true` throws on invalid UTF-8 instead of quietly inserting `�`. Decode `test` and you get the bytes `B5 EB 2D`, which aren't valid UTF-8. This check catches 58,618 of the 59,334.
3. **Control characters.** Some byte soup is valid UTF-8 by accident, and much of it contains NULs and escape codes that real text doesn't. This check catches 226 more.

`peel` returns every layer instead of only the last one. When the answer is ambiguous, I'd rather a person see each step than trust the loop.

```javascript
peel("VTBkV2MySkhPR2RrTWpsNVlrZFJQUT09");
// [ 'VTBkV2MySkhPR2RrTWpsNVlrZFJQUT09',
//   'U0dWc2JHOGdkMjl5YkdRPQ==',
//   'SGVsbG8gd29ybGQ=',
//   'Hello world' ]

peel(encode(encode(encode("password"))));
// [ 'WTBkR2VtTXpaSFpqYlZFOQ==', 'Y0dGemMzZHZjbVE9', 'cGFzc3dvcmQ=', 'password' ]
```

## Every word in the dictionary

To see how often each decoder gets it wrong, I encoded all 235,976 dictionary words three times and decoded them again.

{{< figure src="/img/triple-base64/wordlist.svg" class="wide" alt="Bar chart. Out of 235,976 words encoded three times, the old decoder returned 235,974 wrong. peel returned 490 wrong, and 181 wrong when it only accepts printable ASCII." >}}

The old decoder got two words right, Jean-Christophe and Jean-Pierre, because the hyphen isn't in the Base64 alphabet.

`peel` gets 490 wrong, about one word in 500. Those are words that really are valid Base64 and happen to decode to valid UTF-8 without control characters. `acid` decodes to the bytes `69 C8 9D`, which is `iȝ`, a perfectly legal two-character string. No decoder can tell from the bytes alone that `acid` was the payload and `iȝ` wasn't.

If you only care about English payloads, swap `CONTROL` for `/[^\t\n\r\x20-\x7E]/`, which rejects anything outside printable ASCII. That brings the misses down to 181 and loses the ability to unwrap anything with an accent or an emoji at the core. I'd keep the UTF-8 version and look at the last two layers by eye.

## Where you'll see it

The UTF-16LE branch in `asText` is there for PowerShell. `powershell -EncodedCommand` takes Base64, but of UTF-16LE text, so every ASCII character carries a zero byte after it. That shows up in the encoding as a repeating `A`:

```javascript
encode("Write-Output hello");
// 'V3JpdGUtT3V0cHV0IGhlbGxv'
Buffer.from("Write-Output hello", "utf16le").toString("base64");
// 'VwByAGkAdABlAC0ATwB1AHQAcAB1AHQAIABoAGUAbABsAG8A'
```

Without that branch, `peel` would stop on the NUL bytes and hand you the `VwBy...` layer as the payload. With it, a UTF-16 command wrapped in two more layers of ordinary Base64 comes all the way out:

```javascript
const ps = Buffer.from("Write-Output hello", "utf16le").toString("base64");
peel(encode(encode(ps)));
// [ 'Vm5kQ2VVRkhhMEZrUVVKc1FVTXdRVlIzUWpGQlNGRkJZMEZD...',
//   'VndCeUFHa0FkQUJsQUMwQVR3QjFBSFFBY0FCMUFIUUFJQUJvQUdVQWJBQnNBRzhB',
//   'VwByAGkAdABlAC0ATwB1AHQAcAB1AHQAIABoAGUAbABsAG8A',
//   'Write-Output hello' ]
```

That outer layer already starts with `Vm`, after only three rounds.

A few things this decoder doesn't handle. JWTs and many URLs use the base64url alphabet, with `-` and `_` instead of `+` and `/` and often no padding. Node decodes it with `Buffer.from(s, "base64url")`, and `SHAPE` would need a second pattern. Payloads that were gzipped before encoding decode to binary and stop at the text check. That's the right place to stop. The next step there is `zlib`, not more Base64.

## What to take from this

- Base64 is three bytes to four characters. Each layer is about a third longer, so deep stacks are big.
- Stacked Base64 drifts toward `Vm0wd2Qy...`. Seeing `Vm0w` at the start of a blob is a strong hint that it has many layers.
- "Looks like Base64" is a weak test. About a quarter of dictionary words pass a strict shape check, and nearly all of them pass a loose regex.
- Decode with a strict UTF-8 decoder, reject control characters, and keep every layer so a person can check the last step.
