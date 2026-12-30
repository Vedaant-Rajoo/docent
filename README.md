# Docent for YouTube

Docent is a Chrome extension that gives desktop YouTube a smaller interface, with three tabs on top and one side panel beside the video.

This is an alpha. It requires Chrome 111 or newer and YouTube's dark theme, and runs on `https://www.youtube.com/`.

## What it changes

- Three tabs in the header replace YouTube's sidebar. Home starts with videos you left partway, taken from your watch history, then YouTube's feed with its categories beside the title. Following lists your channels above their latest videos. Library holds History, Watch later, Playlists, and Liked.
- Your account picture opens a menu with uploading, account switching, YouTube's settings, Docent's settings, and the original YouTube.
- One side panel beside the video. Its tabs show Up next, chapters, the transcript, and comments, when the video has them. Playlists and live chat or chat replay add their own tabs. Ask opens in the same panel from YouTube's button.
- The autoplay switch sits at the top of Up next.
- The transcript follows the current line during playback. Hover over the transcript to read without automatic scrolling.
- One dark player bar shows captions, the current speed and resolution, each a list of the choices YouTube offers, picture-in-picture, YouTube's settings, theater, and fullscreen.
- Theater fills the window with the video and moves the side panel below it. The header fades out with the player's controls. Fullscreen shows only the player.

The header keeps YouTube's notifications when you are signed in. Press `Cmd+K` on macOS or `Ctrl+K` elsewhere to focus search, and press it again to leave search.

## Install

[Install Docent from the Chrome Web Store](https://chromewebstore.google.com/detail/docent-for-youtube/jgacckehokmmgehdilofhbjdknipfcbg) for automatic updates.

### Install without the Store

1. Download `docent.zip` from [GitHub Releases](https://github.com/Vedaant-Rajoo/docent/releases).
2. Extract it to a permanent folder. Open `chrome://extensions` and enable **Developer mode**.
3. Choose **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Reload YouTube tabs and use YouTube's dark theme.

Updates to unpacked installs are manual. Replace the files in the same folder, reload Docent at `chrome://extensions`, then reload YouTube tabs. Keep that folder in place while Docent is installed. This package targets desktop Chrome; other browsers have not been tested.

### Try a beta build

Beta builds come from the `dev` branch before they reach the Store. They appear on [GitHub Releases](https://github.com/Vedaant-Rajoo/docent/releases) as pre-releases tagged like `v0.2.0-beta.1`. Install one with the steps above.

A beta loaded this way runs beside the Store version, and both restyle YouTube. Turn off the Store version at `chrome://extensions` while you test. The beta keeps its own settings, and it does not update itself.

### Install from source

There is no build step. Clone the repository, then follow steps 2 to 4 above with the cloned `docent` folder.

```sh
git clone https://github.com/Vedaant-Rajoo/docent.git
```

After updating the source files, click Reload on Docent's card at `chrome://extensions`, then reload YouTube.

## Controls and settings

Pin Docent from Chrome's Extensions menu. Click its toolbar icon to turn the layout off or on across your open YouTube tabs. An `OFF` badge appears while disabled.

Open settings from the account menu in Docent's header, or right-click its toolbar icon and choose Options. Settings open in a separate tab. You can turn Docent off, disable transcript auto-scroll, or show YouTube's Dislike button there. Changes save locally in your Chrome profile.

Turn on **Cycle player options** to advance speed or resolution with each click, wrapping from the last option to the first. Speed runs from slowest to fastest; resolution follows the dropdown order, including Auto. Keyboard users can focus either button and press Enter or Space. The setting is off by default, keeping the dropdowns, and changes apply to open YouTube tabs immediately.

## Known limitations

- The alpha focuses on YouTube's desktop home and watch pages. Mobile YouTube, embedded players, and YouTube Music are outside its scope.
- YouTube's light theme leaves Docent inactive. Some controls depend on YouTube's English labels.
- YouTube changes its page structure and tests different layouts. Updates can break parts of Docent.
- Ask, transcripts, chapters, chat, and other native features appear only where YouTube provides them. Docent does not add an AI service.
- New subscriptions appear above Following after a page reload.
- Choosing a channel above Following opens that channel's videos.
- Some videos have no comments panel. The Comments tab then scrolls to the comments below the video.

## Report a bug

[Open a GitHub issue](https://github.com/Vedaant-Rajoo/docent/issues) with your Chrome and Docent versions, the steps to reproduce, and what you expected to happen. Include the page type and video link if it is public and useful. Mention your YouTube language, window size, and any other extensions that change YouTube. A cropped screenshot can help with layout bugs.

Treat bug reports as public. Remove account details, private video links, and personal information from reports and screenshots.

## Develop

With Node.js 26 and pnpm installed, run this from the repository:

```sh
pnpm install
pnpm dev
```

`pnpm dev` downloads Chrome for Testing into `.chrome`, then opens YouTube in it with Docent loaded and YouTube in dark theme. It keeps the browser profile in `.dev-profile`, so sign in to YouTube there once and your subscriptions stay across runs. Saving a file reloads the extension; reload the YouTube tab to run the new content scripts.

## Check a change

With Node.js 26 installed, run this from the repository:

```sh
node check.js
```

The script checks settings, extension toggling, the header, Keep watching, the player bar, the video tabs, chat and panel switching, transcript scrolling, and navigation using simulated browser APIs and page elements. Check layout changes on YouTube too; this script cannot verify how the page looks or whether YouTube has changed its markup.

## Privacy and license

Read the [privacy policy](PRIVACY.md) for details about page access and local settings. Docent is released under the [MIT license](LICENSE).

Docent is an independent project and is not affiliated with YouTube or Google.
