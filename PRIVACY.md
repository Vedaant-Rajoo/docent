# Privacy policy

Docent for YouTube is maintained by Vedaant Rajoo.

Last updated: December 30, 2026

Docent changes the layout of desktop YouTube. It uses information in your YouTube tab to display navigation, manage native panels, and provide playback controls. The extension has no developer-operated server or analytics service.

## Information used in your YouTube tab

Docent reads the current YouTube page address and video identifier to apply the right layout as you navigate. It uses YouTube's guide data to show subscribed channels above the Following page, including channel names, identifiers, image URLs, and indicators for new videos. It copies the address of your account picture from YouTube's header for its own account button.

On the home page, while you are signed in, Docent reads your YouTube watch history page to show up to three videos you left partway. It uses each video's identifier, title, length, and how much of it you watched. This list stays in the tab's memory and is read again after you open a video. If you remove a video from it, Docent saves that video's identifier and how much of it you had watched, so that it stays off the list until you watch more.

The extension also uses player state, available playback speeds and video qualities, whether the video offers live chat or chat replay, panel visibility, and transcript row positions. It handles clicks on page controls and the search keyboard shortcut to open panels and restore focus. Your browser's platform name determines whether the shortcut hint says Cmd or Ctrl. When you leave a video that is playing, Docent uses its identifier, title, channel, and playback position to show the mini player. When a video ends or cannot play, it uses YouTube's page data to show the next video or the reason. It checks whether you are signed in to choose between your account button and Sign in. Docent does not keep a record of clicks, keystrokes, or videos watched outside that list.

This information stays in the tab's memory. Apart from the videos you remove from Keep watching, Docent does not save YouTube page content in extension storage. Cached guide data can remain until the tab is closed or fully reloaded.

Comments, live chat, and Ask are YouTube's own components. Messages and questions you submit through those components go through YouTube. Docent does not extract their text or send a separate copy to its maintainer.

## Saved settings

Docent saves these preferences in `chrome.storage.local`:

- Whether Docent is enabled.
- Whether transcript auto-scroll is enabled.
- Whether YouTube's Dislike button is shown.
- Whether player speed and resolution controls cycle through options on click.
- Whether Shorts appear on Home.
- The theme: matching YouTube, light, or dark.
- What the side panel opens on.
- The mini player's style.
- Whether theater mode carries over to the next video.
- Whether you have seen the introduction to what Docent moves.
- The last 50 videos you removed from Keep watching, as identifiers with the percentage watched.

This information applies across YouTube tabs in the same Chrome profile. It remains after a browser restart. Docent does not use Chrome's sync storage or send any of it to its maintainer.

## Requests to YouTube

While enabled, Docent can ask YouTube's existing guide service to load your subscriptions, and can load your watch history page. It also displays channel images, your account picture, and video stills from YouTube's image servers. These requests use your browser's existing YouTube session and can expose ordinary request information, such as your IP address, to YouTube and its image providers.

YouTube continues to handle video playback and interactions with its own features under [Google's privacy policy](https://policies.google.com/privacy). Docent does not read your passwords, authentication cookies, or sign-in tokens.

## How information is used and shared

Docent uses the information it accesses to provide its YouTube layout and controls. The extension does not transmit that information to its maintainer, sell it, or use it for advertising. It has no telemetry or automatic error-reporting service. It does not use information to assess creditworthiness or make lending decisions.

Docent's use of information follows the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/privacy), including its [Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

## Your choices and deletion

You can turn Docent off with its toolbar button or in its settings. Saved preferences remain while it is disabled.

Uninstall Docent to remove its local extension settings. Fully reload any open YouTube tabs to clear Docent's page scripts and cached page data. Removing Docent does not delete information held by YouTube, such as subscriptions, comments, or watch history.

## Questions and bug reports

You can ask questions or report problems through [GitHub Issues](https://github.com/Vedaant-Rajoo/docent/issues). Treat anything you post there as public. Do not include passwords, account details, private video links, or other personal information. The maintainer uses the details you choose to provide to answer questions and investigate problems. GitHub hosts those reports under [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

If Docent's data handling changes, this policy will be updated with a new revision date.
