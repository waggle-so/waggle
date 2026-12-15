# Commit the intro slides to git?

Decided: 2026-12-15 · Case: c_244bb6a2-b658-4eac-98cd-0711dc4431e6

## Question and choice
The slides at waggle.so/intro were deployed from a scratch copy and were not in git. The human chose
"Branch and PR now": commit site/intro/index.html on a new branch and open a PR to main. The agent does
not merge it.

## Why
The next site deploy from main would remove /intro. A PR keeps the page alive.

## Constraints
- The PR holds only site/intro/index.html and this record.
- No app release: the installed app is 0.2.81 and main has no code change after it.

## Ruled out
- After the demo: a site deploy today would remove the page.
- Keep it off git: the deck is useful after today.

## Comments
none

## Open questions
none

## Sources
Case c_244bb6a2-b658-4eac-98cd-0711dc4431e6; site/intro/index.html.
