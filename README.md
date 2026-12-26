# Philip Grundy

[philipgrundy.github.io](https://philipgrundy.github.io/) covers my work in finance, operations and business systems in Peterborough. It uses plain HTML, CSS and JavaScript. No server-side code, build step, analytics or third-party scripts are required.

## Personal projects

The [Suika bot](https://philipgrundy.github.io/projects/suika/) plays live on its page: the game engine, two small neural networks and the search run in the visitor's browser as WebAssembly, spread over a few threads. The [shader page](https://philipgrundy.github.io/projects/shaders/) runs four WebGL 2 examples. The site serves a [public CV](https://philipgrundy.github.io/cv/) and links to LinkedIn for contact.

## Local development

Run these commands from the repository root. Start the server in a separate terminal and visit [the local homepage](http://127.0.0.1:8000/). The site uses root-relative paths.

```sh
python -m http.server 8000 --bind 127.0.0.1
```

The bot itself (`brain.wasm` and `networks.bin` in `assets/suika/`, `suika-bot.js` and `suika-thread.js` in `assets/js/`) is built outside this repository and copied in. `node tools/suika-pictures.mjs` redraws the pictures of the fruit.

Fira Sans is self-hosted under the SIL Open Font License. The licence is included in `assets/fonts/`.
