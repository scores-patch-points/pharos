# Third-party notices

## khora (MIT)

The `reader-stack` door is a refactor of the install tools of the khora repository
(`scores-patch-points/khora`, MIT licence), pinned at commit
`d3ce14a714adc6dbbf373695a414e79555a11187`.

The khora files themselves (`install.sh`, `setup-proxy.sh`, `local-up.sh`, `integrations/claude-code.sh`,
`integrations/curl.sh`, `integrations/ollama.sh`, `claude-code/scripts/run.sh`) are **not copied into this tree**.
`doors/reader-stack/upstream/SOURCE.json` lists each path with its sha256. The door fetches the files read-only from
the public repository at that commit and compares the hashes (`install reader-stack --with-verify-source --apply`);
a mismatch fails the step. The door's own code (`doors/reader-stack/steps/`, `bin/`) re-implements their behaviour
and is mapped against them in `doors/reader-stack/DIFF.md`.

The licence text of khora at the pinned commit, as required by its terms:

```
MIT License

Copyright (c) 2026 Michael Lacy

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

khora's `LICENSE` file at that commit is the MIT text above and is what governs; the `license` field of its `package.json` names a different identifier and is treated as a stale metadata value, not as the grant.

## noble-curves and noble-hashes (MIT)

`lib/vendor/noble-curves/` and `lib/vendor/noble-hashes/` are copies of files from the npm packages `@noble/curves` 2.4.0
and `@noble/hashes` 2.4.0 (https://github.com/paulmillr/noble-curves, https://github.com/paulmillr/noble-hashes). They give
browsers Ed25519 and SHA-512 (`lib/ed25519.mjs`).

Only the files that `@noble/curves/ed25519.js` imports are copied, with each package's `LICENSE`. The one change is in four
import lines, where a package name became a relative path so a browser with no bundler can load them. Every file's sha256 is
in `lib/vendor/VENDOR.sha256` and checked by `test/vendor.test.mjs`. `node tools/vendor-noble.mjs <node_modules> --check`
compares the folder with the published packages. Registry integrity of the two packages as copied:

```
@noble/curves 2.4.0  sha512-P4/62zrgfH33CneE3Dn4WhJVA22YUU0eR51wKIan4NVRvwsA0YnPTwWGpNbpuacSujmSFLvyzpyuR30+fbq2Ew==
@noble/hashes 2.4.0  sha512-X5XaVWZIBCT7HHZGm5I7ZQXDwLG+bGXuSrMQAW+7Zvl87h1kmc1ZB1VSRJcpUfoUrGQp4Fkoxm5kZ+Ms+aW+eA==
```

The licence text of both packages:

```
The MIT License (MIT)

Copyright (c) 2022 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

pharos itself is MIT: see [LICENSE](LICENSE).

## quickjs-emscripten and QuickJS (MIT)

`lib/quickjs/` holds the files of `quickjs-emscripten-core`, `@jitl/quickjs-wasmfile-release-sync` and
`@jitl/quickjs-ffi-types`, all 0.32.0: the QuickJS JavaScript engine built to WebAssembly, which `run` uses to contain
a script on any operating system. They are copied by `tools/vendor-quickjs.mjs`, which changes only package names in
imports into relative paths; `lib/quickjs/VENDOR.sha256` pins each file.

The licence texts, as required by their terms:

```
quickjs-emscripten:
The MIT License

quickjs-emscripten copyright (c) 2019-2024 Jake Teton-Landis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.


quickjs:
QuickJS Javascript Engine

Copyright (c) 2017-2021 Fabrice Bellard
Copyright (c) 2017-2021 Charlie Gordon

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
