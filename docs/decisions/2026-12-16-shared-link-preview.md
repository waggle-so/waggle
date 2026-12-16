# What should a shared link show in Telegram and Slack?

Decided: 2026-12-16 · Case: c_7f664ac4-3f06-40d7-8500-f7461dfe31b4

## Question and choice
A shared case link (app.waggle.so/d/<id>) showed as a bare URL in Telegram: the page had no preview tags. The operator chose: "Show the case title and a Waggle card image for open links. Show a plain Waggle card for email-only cases."

## Why
- The operator wants "a nicer preview" when they paste a link in a chat.
- Anyone with an open link can already read the case, so its title in the preview adds no new risk.
- An email-only case is closed to everyone not listed. Its title must not reach a chat app's servers, so it gets a plain card.
- The operator asked how a shared Claude artifact does it. From memory (not checked), it shows the title and one fixed image, never the content. This choice works the same way.

## Constraints
- Open link ("link" mode): og:title and twitter:title are the case title. The description is fixed text.
- Email-only ("emails" mode): the page HTML carries no case title at all: not in `<title>`, not in the meta tags, not in the `<h1>`. The page script sets the title from the case state after the reader signs in.
- The preview never carries options, answers, comments or the artifact.
- The image is the site's existing 1200 x 630 card, https://waggle.so/og.png. No new binary in the repo.
- Titles in the tags are HTML-escaped.

## Ruled out
- Plain Waggle card for every link: all links look the same in a chat, and open links gain nothing from hiding the title.
- An image for each case with the question and its options: the relay must draw images, which is more work and more cost. It can come later if the plain card is not enough.

## Comments
- "how does claude artifact shared work?": answered in the case, as above.

## Open questions
- A card image made for shared cases (instead of the site's card) needs a new PNG in `site/`. Not done now.

## Sources
- Case c_7f664ac4-3f06-40d7-8500-f7461dfe31b4
- `relay/src/page.ts` (casePage, previewTags)
- `relay/src/index.ts` (the `/d/<id>` route; a case is "link" or "emails")
- `site/og.png`
