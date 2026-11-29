# Changelog

Newest first. Where a claim has a test, the test is named; what is not measured
says so.

## 0.4.2

**A typo in `CMCP_MODE` no longer hands over the controls.** `read-only`,
`readonly ` (with a space) and `ask ` all ran as `allow` in 0.4.1 - every write
tool listed and carried out without a question - because the value was not
trimmed and anything unknown fell back to `allow`. Now case and surrounding
spaces do not matter, unset or empty is still `allow`, and any other value runs
`readonly`. The server says so in one stderr line that names the value and the
valid ones, in `computer_permissions` (`modeWarning`), in the reason a refused
write gives, and in its instructions to the model.
`test/tilstand-tastefejl.mjs` checks all of it through a stub helper, including
the refusal a write call gets.

**More buttons that lose work now ask.** "Discard All Changes", "Discard All 3
Files", "Forkast ændringer", "Kassér", "Empty Bin", "Move to Bin", "Papierkorb
entleeren", "Replace", "Erstat", "Revert" and "Wipe" went through in 0.4.1: for
a button the name is the only thing the gate can judge. A second word list,
matched on whole words without regard to case or accents, adds discard, revert,
wipe, replace, overwrite, empty, bin, purge, destroy and don't save, the Danish
forkast, kassér, erstat, overskriv, tøm and gem ikke, and German words for the
same and for delete, remove, reset, quit, close, sign out and uninstall. The
English words also count in their -ing and past forms ("Discarding…",
"Overwriting", "Wiped", "Discarded" and so on), and "Do Not Save" asks like
"Don't Save"; whole words still, so "Replacement" and "Reversed" do not ask.
"Replaced", "Overwritten" and "Destroyed" ask only as the whole name, so a status
such as "Replaced 3 occurrences" does not, and the -s forms are not on the list:
"Baby Wipes" and "Replaces part #123" are nouns and descriptions, not buttons. On
purpose, "Replace All" in a find bar and "Don't Save" in a save dialog ask too:
one question too many is cheaper than lost work. It is still a word list - a
destructive button with a name it does not know goes through - and the README
now says exactly that instead of "Anything that deletes or clears asks every
time". `test/farlige-ord.mjs` holds the names and the near misses that must stay
quiet (Reverse, Combine, Tømrer, Erstatning); `test/knap-ord.mjs` 17-22 presses
and clicks them through the server.

**macOS's own Danish and German buttons are on the list.** AppKit names "Discard
Changes" "Annuller ændringer" in Danish, the Revert button "Vend tilbage" and
"Letzte Version", and the Revert To menu "Tilbage til" - and those went through.
They are matched as whole phrases, so "Annuller" (Cancel) and "Tilbage" (Back)
alone still do not ask. "Vend tilbage", "Tilbage til" and "Letzte Version" ask
only when the phrase is the whole name of the button or a whole step of the menu
path, so a link such as "Tilbage til forsiden", "Gå tilbage til login" or "Letzte
Version herunterladen" does not. macOS's own Revert commands with a longer name
are on the list as whole names too: "Tilbage til gemt", "Tilbage til original",
"Vend tilbage til snapshot…", "Zurück zur letzten Version", "Zurück zum Original"
and the like, the Apple menu's "Log <name> ud…" (not a login such as "Log ind
for at tjekke ud"), and "Annuller ændring" (Discard Change), which a longer name
such as Notes' "Annuller ændring af rækkefølge på kolonne" (Cancel reorder
column) does not trigger. Punctuation around a name does not make it another
name ("Vend tilbage." still asks, and so does a back link with an arrow, "←
Vend tilbage"). Where Apple
translates Revert as "Tilbage", "Zurück", "Abbrechen" or "Standard" alone, a word
list cannot tell it from Back, Cancel and Default, and it does not ask.
`test/farlige-ord.mjs` 6 checks the list against the words of AppKit and of the
apps in /System/Applications, AppKit, HIToolbox and Finder on the Mac it runs on
(6g, 6n: every title whose English is a Revert command); `test/knap-ord.mjs` 24-27 presses and clicks such links and buttons
through the server.

**A name is compared the way a person reads it.** "Gem ikke", "Don't Save" and
"Nicht sichern" went through when written with a no-break space (macOS uses one
in some German buttons), two spaces, an invisible character such as a zero-width
space or a soft hyphen, or full-width letters - and so did "Delete" and "Slet"
from the older list. Names are now NFKC-normalised, invisible characters are
tried both removed and as a space, and runs of spaces count as one. Letters from
another alphabet that look Latin (a Cyrillic "с" in "Discard") are not folded.
The consent question for a menu item now says it may delete, clear, discard,
replace, close, quit or sign out something, instead of only "deletes or clears".

**`CMCP_BUDGET_SEK` can no longer switch off or weaken a redaction fallback.**
`nan` and `inf` were accepted, and a comparison with `nan` is never true, so a
window the scan had not reached in time was not blacked out whole, and a very
large number did the same. The server now accepts a plain number of seconds from
0 up (digits and one decimal point, nothing else), uses 30 for anything above 30
(the time a helper call may take), and the default 10 for anything else, with
one stderr line. The helper applies the same rule to the same characters itself,
so `1e2`, `0x10`, `+5` and `-0` get the default in both, and so does a value with
an invisible character in it, such as a zero-width space; only ordinary spaces,
tabs and line breaks around the number are ignored. Up to 30 s counts for
`computer_find` and `computer_inspect`. Redaction keeps its own 10 s, whatever
the value: a window it reaches later than 10 s into the scan is blacked out
whole, so a higher budget cannot bring back the precise but possibly incomplete
scan that was rolled back on 24 September 2026. A lower value still makes
redaction stricter: 0 blacks out every window whole. `test/budget-graense.mjs`.

**Programs added to the lists.** Ask once per session: Alacritty under its real
ID `org.alacritty` (0.4.1 only had `io.alacritty`, so Alacritty never asked),
IntelliJ IDEA and PyCharm Community, VSCodium and VSCodium Insiders. Ask every
time and black out: KeePassXC, Enpass (both the download from enpass.io and the
Mac App Store version, which has its own ID) and the Proton Pass app. Each ID is
taken from the maker's own source, listed in `test/app-lister.mjs`. GoLand, Rider,
CLion, PhpStorm, Android Studio, Strongbox, Keeper and NordPass are not on the
lists yet: their IDs could not be confirmed from such a source. None of the new
IDs has been measured on a running copy of the app.

## 0.4.1

**The first npm release since 0.1.0.** 0.2.1, 0.2.2 and 0.4.0 were never published to npm (0.2.0 only as a GitHub
release); everything in their sections below ships in 0.4.1. The notes in this section are what changed since the 0.4.0
section was written.

**The consent box no longer says password apps ask while the agent works in the
background.** In the background they are refused outright, but the box said
"Password apps still always ask". It now says "Password apps stay refused while
it works in the background." The text shown in the foreground was already true.
`test/ikon-godkend.mjs` D2 checks the wording, and fails with the old text.

**The MIT license ships with the package.** The npm package did not carry
`LICENSE`; it does now (`npm pack` lists it), and the MCPB bundle copies the same
file list.

**The lockfile was renewed on 1 November.** An `npx` install has no lockfile and
resolves the newest versions in range; on 1 November that was MCP SDK 1.32.2,
with no `npm audit` findings. 0.4.0's lockfile, which the tests and the MCPB
bundle install from, had SDK 1.32.1 and five audit findings (zod, body-parser,
@hono/node-server, fast-uri, qs). It was replaced that day by a fresh
resolution of this version's `package.json`; newer releases in range can
appear after it. The SDK also has to be at least 1.32.1.

**Several agents at once.** In `test/parallel.mjs`, 5, 10 and 15 agents work in
the background while another test types into TextEdit. An agent that opens a
Finder window brings Finder forward for a moment, and the front is handed
straight back - the longest one that was handed back lasted 2.8 seconds. In
eleven completed runs on GitHub's Mac, on macOS 15.7 and 15.8 alike, it happened twice at
32 of 33 levels; the recording on the front page shows the same thing. In one
of 65 such moments the front could not be handed back: Finder stayed in front
for the rest of that round (at least 40 seconds), and the reply said so
(`gave_back: false`). Under load an agent can also stop and wait when it cannot
tell which app the person is in - it then does nothing - and one run hung until
GitHub's time limit; the cause of the hang is not found. None of this is fixed
in this version. Every word the typing test sent into TextEdit was verified by
the helper (4,939 of 4,939 across the eleven runs); whether keys typed by hand
during such a moment land in Finder is not measured. The test used to blame
whichever agent happened to start during the moment - even one that only
reads - and now judges it on GitHub's Mac the way it already did on a person's
own Mac.

**Tests.** `test/stille-vej.mjs` gives `scroll --app` a point, as 0.4.0's helper
requires; on a foreign Mac that check had failed on 0.4.0. The mutation gate now
prints the last lines of a test that fails before anything is mutated.
`scripts/release.sh` looks for the CI run in the last 100 runs, not 20.

**Known limits found while measuring 0.4.1.** The mutation gate on GitHub's Mac
runs `test/baggrund-mus.mjs` after the many-agents test, and there a menu
opened by a click behind is not closed again (`menu_closed: false` in the
reply) - with Finder in front, and in two runs that put Script Editor in front
first, with Script Editor in front - though these menu checks pass in the
suite. The cause is not found. Its 38 mutants are therefore not proven on a
foreign Mac. In `test/sikker-frigivelse.mjs`, the check that the helper process
ends within 500 ms of a stop (F2b) failed in 4 of 13 completed runs by
1 November (517-546 ms), on 0.4.0 and 0.4.1 alike; the mouse button was
released in all of them (F2).

**Corrected.** The 0.2.1 notes below said "Password managers ask every single
time, in every mode." In background mode they are refused, not asked; in the
foreground they ask every time. The 0.4.0 notes say "A click behind never leaves
a menu over your work." In the mutation gate on GitHub's Mac a menu opened by a
click behind was left open, and the reply said so (`menu_closed: false`).

**The web goes through the Chrome you already use.** The instructions the server sends with it now say that a step
on the web uses the Chrome the person normally uses and is signed in to - not Safari, a new profile or another
browser - and that the agent asks the person when it cannot tell which profile a task belongs to. This server does
not do the work inside pages as well as Browser MCP does (this server reads Chrome pages through the accessibility
layer; Browser MCP acts in the page itself), so when Browser MCP's tools are in the session, the work inside the page is theirs, in the
profile where their extension is installed; when they are not and the task is mostly in web pages, the agent says
once that Browser MCP does that, with its install line, and never installs it itself. Test: `test/laering.mjs`
1c-1h.

**Chrome pages are visible, and their password fields are blacked out.** The switch
we set to make apps build their accessibility tree is Electron's; Chrome does not
have it (asked for it by name, macOS answers -1728). Chrome's own is the one a screen
reader sets, `AXEnhancedUserInterface`, and the helper now sets it in Google Chrome
(every channel, Chrome for Testing included) and in Edge, Brave, Arc, Vivaldi, Opera
and Chromium - not in other apps, where it animates window moves. Measured on Chrome
156: a test page went from 0 page elements to 6, its password field found as secure;
writing into a page's text field verified; writing into the password field refused
(`secure-field`); the redaction scan of a heavy everyday Chrome took 0.14 to 0.54 s.
Chrome builds the page in the background, 3 to 15 seconds after it is first switched
on. While a Chrome window's page is not readable - still building, or empty - a search
that finds nothing says `tree_building`, and screenshots black that window out whole -
and now say why: the helper's `redaction_note` reaches the agent instead of being
dropped by the server (`test/redaction-note.mjs`, both directions mutation-proven).
Costs and changes, written in the README: Chrome keeps full accessibility mode until
it quits; its windows may animate when moved (not measured); password managers that
run inside a browser are treated like the native ones (see below); `CMCP_INGEN_ELECTRON=1` leaves Chrome off too.
Only Google Chrome is measured. Tests against a real Chrome: `test/chrome-side-live.mjs`,
`test/chrome-dyb-side-live.mjs` (a password field deeper than the scan reaches blacks
the window out), `test/chrome-popup-live.mjs` and `test/chrome-mcp-live.mjs` (through
the MCP server; red on a helper without the switch) - all green twice on 5 Nov. Four
mutants turn them red: the gate blacks out nothing, an empty web area counts as built,
Chrome is never recognised, the depth-and-lookup rule removed. Two do not: turning off
the "switched on just now" flag (the search's own check gives the same signal), and the
rule for windows that are not ordinary browser windows (no such window with a page could
be made: Chrome does not load an unpacked extension from the command line). Evidence in
the 5 Nov run logs. `test/claims-offline.mjs` 8b-8f checks that the code and the shipped
binary carry the switch.
After a second review (two reviewers, 5 Nov) the gate fails closed in more places: a
Chrome window passes only when the search for its pages reached the end and no lookup
answered "don't know" (a timeout, an element Chrome rebuilt mid-scan, a failure); a
window with a web area needs content whatever its role; every Chrome window of at
least 200x120 goes through the gate whatever its role, so an extension popup of that
size is covered from the moment it opens and Chrome's own large bubbles are blacked
out while they are open (the note names a browser panel without a page as one possible
reason); and on the call that switches Chrome on,
small windows go through it too. A popup smaller than 200x120 is covered once its page
exists in the tree, not in the moment before. The
screenshot note names the reasons per app, `secure-rects` returns them
(`whole_window`), and `version` lists `chrome-page-redaction`, so an agent can tell
which helper it runs. The Chrome tests say `SPRUNGET OVER` - proved nothing - when the
screen is locked, instead of passing.

**Password managers inside a browser are kept out, like the native ones.** Once Chrome
pages were readable, so were 1Password's and Bitwarden's popups, web vaults and Chrome's
own password page. Now a web area whose address is the browser's password page, a known
web vault (1Password, Bitwarden, LastPass, Dashlane, Proton Pass, Keeper, NordPass,
RoboForm, Avira, Google Passwords) or one of eighteen known password-manager extensions
in Chrome and Edge - each id checked against Chrome Web Store or Edge Add-ons on 5 Nov -
is never returned by `computer_find`, `computer_inspect`, `computer_focused` or the
click gate's lookup (the answer says what was left out), its window is blacked out whole
in screenshots, typing (also the direct accessibility route) is refused, and a click is
refused - with or without an app named, and also when the page could not be ruled out, and
nobody is asked. Four review rounds measured why asking was not enough: a yes to a blind click
could not be tied to the page (a second lookup could see an ordinary button; process, frame and
reason survive a navigation), and browsers outside the send gate's list clicked after a yes. A
click without an app is judged by ONE lookup of the point, in every browser (`test/bundet-maal.mjs`
12d, 12f, 12i, 12i2, and 12e1-12e6 for every reason a page could not be ruled out; 12l checks that
an ordinary click in Chrome still goes through; switching the refusal off turns ten of them red),
and a point that became such a page while an ordinary click waited is not clicked (12k). A drag is judged
too: one with an end in such a page is refused (13c, 13c2, 13d), and its start point is judged exactly like a click there -
the send gate, the dangerous-button rule, the same single lookup and the recheck under the lock - since the mouse goes
down on it and the helper's stop path lets it up in the same place (13a, 13b, 13h, 13i; a guess at «the same element»
was measured to be bypassed and to block sliders and text selection, so it was dropped: 13f, 13g, and 13e for an
ordinary drag, still go through). The send verdict is taken for the app under the start point, also when the
consent is for the riskier app at the other end (a drag from a Send in Chrome to Terminal: 13j), and the recheck under
the lock requires that same app under the start point (13k; start and end swapping owners while it waited; 13s for a
click; 13t for a drag whose start becomes a Send under the lock). When the consent is for another app than the one the
message is sent from, the question names both (13u: a drag from a Send to 1Password). The
dangerous-button rule is taken again on every lookup made under the lock, for clicks and drags: OK when judged and
Delete at any recheck is not clicked (13l, 13m; 13n with an app; 13q in a browser with an app, where the point is looked
up twice; 13o and 13r, an unchanged OK, still go through). A button that turns dangerous AFTER the last lookup is not
caught - nothing can see that without clicking. A dangerous button the person approved must still be the same
button (name and role) at every lookup under the lock - a yes to «Delete» is not a click on «Erase all» (13w) - and the
question now names it: «Click on screen at 10, 10 - on «Delete» in Finder» (13w, 13x; 13v holds every lookup, not only
the last). Clicking the TEXT inside a button (B7) is judged as the button: the helper now gives a point's pressable ancestor
(`control`), so the text in a web chat's Send asks with the recipient and the message (13z1) and the text in «Delete» asks every
time and names it (13z2); an older helper without the field behaves as before. The ancestor can only make a verdict
stricter, never milder: a nameless icon inside a button called «Open» is still asked about, as it was before (13z3), and a
name the page puts on several lines is shown on one line in the question (13z4). A name is only a name when it has a
visible letter or digit: a space, a line break or an invisible mark (`aria-label=" "`, U+200E, a Hangul filler) no longer counts, so it cannot
switch off the «we don't know what this is» rule (13z5-13z9). Known cost: the text of a link whose name
looks dangerous («Slut med …», «Delete …») now asks like a click on the link itself, in a web chat or webmail the text
of a link with a send word, far from the text field, is refused like an untied Send, and a named element inside a
button that has no name (common in Electron and web apps) is now asked about too. In the send gate, a recipient or a message
made only of blank or invisible marks (U+200E, Hangul fillers, the braille blank, lone accents and the like) counts as
unreadable, so nothing is sent, while «👍» is still asked about; a browser window whose title is blank or invisible is
treated as a chat, so Return there asks. Known limits, for 0.4.2: `computer_press` does not ask about
a nameless or icon-only button the way a click does, and its question shows what the agent searched for, not the element's
own name. The npm package carries the helper that the live Chrome tests proved; the binary attached to the GitHub release and
the .mcpb bundle are built by CI from the tag. Opera GX, Comet and Dia (Chromium), Orion and
DuckDuckGo (WebKit) and Zen (Gecko) are browsers for both the helper's password-page gate and the send gate - their ids read
from Homebrew's cask data, not measured on an installed copy. A search that stopped early now also names the password manager
pages it skipped (as not-found already did), and a blur answer says how many windows it reached (`windows_scanned`). The
send gate now knows every browser the helper knows - Chrome Beta, Dev and for Testing, Edge's three channels, Brave
Beta and Nightly, Firefox Nightly - compared without case, so a web chat's Send there is judged like in Chrome
(`test/claims-offline.mjs` keeps the two lists in step). A web page whose address cannot be read - in any app, since the address rule applies
to web areas everywhere - or an element whose role cannot be read in a browser counts as
one that cannot be ruled out.
`version` lists `browser-password-pages`; `vault-url --url` answers the address rule on its
own, and `test/vault-adresse.mjs` checks every entry both ways (two mutants turn it red).
Rules with no behavioural test of their own (read in the code, not measured): the page
search must reach its end, the extra "don't know" error codes, the baseline taken before
the gate, a failed window lookup counting as unreadable, the segment rule for other Chrome
channels, the size rule regardless of role, the role and app checks in the focus walk, and
the two small-window rules - Chrome makes `window.open` popups at least 520x446 (measured),
so no test can reach a smaller one - the role checks that skip a browser branch in find and
inspect (and mark the answer incomplete, so a write never picks the one match left), and
the empty role in a password-page answer for older servers. The click gate's recheck just
before the click has a test of its own (`test/bundet-maal.mjs` 12a-12c and 12b2: an unchanged
point is clicked, a point that became a password page, could no longer be ruled out, or cannot
be looked up again is not;
two mutants turn it red). The check sits on the
web area, not the window, so a suggestion menu inside another page is covered too, and
it applies in any browser that exposes the address (extension pages: Chrome and Edge only). Not covered: self-hosted vaults,
unlisted extensions, Safari's and Firefox's extension pages, window and menu titles (as
for native apps), Chrome's own password bubbles and autofill rows (native panels, not
pages), screen recordings, and a vault navigated away from in the instant between
capture and scan. It is a guard against accidents, not a fence: non-text keys,
developer tools and the clipboard are not covered. Test: `test/chrome-vault-live.mjs` against a real vault address (`https://vault.bitwarden.com`, served locally over HTTPS and pointed at with `--host-resolver-rules`; Chrome does not open its own password page from the command line). Every whole-window and skipped-page reason tied to an app now carries the process it came from (`Google Chrome [pid 4321] (...)`, and `pid` on inspect's denied password-page node), because two Chrome processes share one name: the test requires each signal to come from its own Chrome process and matches the vault reason's exact wording (not the "role could not be read" reason); a check before and after, which an unreadable window elsewhere could fool, was dropped. `test/chrome-dyb-side-live.mjs` binds its depth reason the same way.

After the third review (R7-R9, 5 Nov): `computer_press`, `computer_set_value` and
`computer_wait_for` say when they skipped a password manager page and then found nothing or ran out of time (`skipped_password_pages`)
instead of only "nothing matched", so an agent does not keep searching (`test/chrome-vault-live.mjs`
4-5); a write into a focus inside such a page says what it is rather than "a secure field"; a
host written with a final dot (`vault.bitwarden.com.`) and doubled slashes in the path are the
same page (`test/vault-adresse.mjs`); an app without a bundle id counts as a possible browser in
find and inspect, as it already did for the focus; a page whose address cannot be read marks the
search incomplete, as an unreadable role does, so a write never picks the one match left; and a write that stops because part of a
browser's tree could not be read says that, not that the search ran out of time.

**The screen without a question, if you want it.** Set `CMCP_SCREEN_ASK=0` and an
agent that needs the screen borrows it with no question and no Touch ID - at once, or
eight seconds after another agent's loan ends, so the one before has had time to stop
(a server killed outright can still leave a helper running: known limit). While it
waits, the box offers only `Deny`. It is still the same loan: one agent at a time per
menu bar icon, each step waits while you use the keyboard or mouse, and `Take the
screen back now` takes it back - so do Esc and `⌃⌥⌘.` when the icon could register
them. Take it back, and that agent is refused for two minutes with the words to stop
and tell you in the chat, and its next loan asks you; no agent gets the screen without
a question for those two minutes - on a clock that does not jump, and kept if the menu
bar icon restarts (not across a restart of the Mac). A server that is closed mid-step
(its client ends, a signal, or the client is gone) now stops what it is doing before it goes: it
refuses new calls that type, click or start a recording, gives its writing helpers a moment, ends
one that hangs and lets go of a held drag - measured well inside the four seconds the MCP
SDK's own client allows (a helper that is only looking can outlive it); the menu bar icon also says why a loan ended, so a take-back
in the loan's last second is still a stop. A typo keeps the question. The audit log says whether
you were asked. (`test/skaerm-laan.mjs` 14-16, `test/ikon-menu.mjs` 3f-3h,
`test/ikon-boks.mjs` 5z)

## 0.4.0 (never published - included in 0.4.1)

**A stop lets go of the mouse button and starts nothing new.** A drag holds the
button down for up to a few seconds, and a click or a key is down for a moment.
If the screen loan ended or you pressed `Stop all agents now` in that moment, the
helper used to end on the spot - and the button could stay held down for the
whole Mac. Now the helper looks for the stop right before the first click, key or
text and between them: a step that had not started is not sent; a drag that had
started is moved back to where it began and released there (stopped in its first
brief hold, that is a click on the starting point); a click series stops between
two clicks; typing stops between two characters; and the answer says how far it
got. A helper that hangs is ended two seconds later, and if it was dragging and
the button is still held down, a fresh helper moves it back to where the drag
began and releases it there - if you happen to be dragging something yourself at
that very moment, what you hold is carried there and dropped too.
(`test/sikker-frigivelse.mjs`)

**Stop from the keyboard.** `⌃⌥⌘.` (Control-Option-Command-period) stops every
agent at once, the same as `Stop all agents now`, whatever app is in front - while
the menu bar icon runs, that is while an agent is connected (the icon quits ten
seconds after the last one, and "Hide this icon" quits it too). While Computer MCP runs it keeps `⌃⌥⌘.` for itself (and `Esc`, during
a screen loan), so another app's shortcut on the same keys stays quiet in that
time. The icon's menu shows the shortcut only when it works: if another app
holds it (macOS can use the same keys for Increase Contrast, if you turned that
on), the menu does not show it and the menu item and the box are the way to stop.
While an agent has the screen, `Esc` on its own does the same and hands the screen
back - and only then; the box says so, unless Esc could not be claimed. An agent
cannot press either for you: the helper has no key for the period, and no agent
can send `Esc` to the whole Mac - only to an app (`computer_key` with `app`).
(`test/stop-alle.mjs` S18-S19)

**Stop every agent with one click.** `Stop all agents now` is in the icon's menu
while an agent is connected or has the screen (unless you hid the icon), and in the box while one is working or has the
screen. Every Computer MCP agent on this Mac that uses the same state folder sees the
stop at its next check (twice a second, not a hard limit) and stops, also those working in apps behind your
window (a recording that is just starting is ended as soon as it has): a call that
is waiting is never carried out, a question still waiting in the box is
withdrawn and a yes you gave it no longer counts, every "yes for the rest of this
session" is withdrawn, a recording stops, an unredacted screenshot being taken is
not handed over, a screen loan is handed back, and a step already running is
stopped the same way as when you take the screen back. A dialog that is already
open stays until you close it, but its answer no longer counts. For two minutes
anything that writes - including starting a recording or an unredacted
screenshot - is refused with "Stopped", and the agent is told to ask you in the
chat before it goes on; after that it can act again. Reading still works. Each
stop is in the log. (`test/stop-alle.mjs`, `test/svar-senere.mjs` 15)

**The agent waits for you instead of giving up.** When an agent wanted to act in
the app you are working in, it was refused at once and had to try again itself;
with the screen lent, a step waited only 5 seconds for you to pause. Now the step
itself waits - for you to leave that app, or to pause on the keyboard and mouse -
for up to about 40 seconds, shown in the box. If you leave, it carries on in the
same call; just before it acts, it checks again that you have not gone back to
that app. If you are still there - or it cannot see which app you are in - it
answers "Waiting" (not a refusal) and does nothing. The agent's client can cancel
the wait. (`test/vent-paa-mennesket.mjs`)

**A call has one time budget.** Waiting for you, for another agent in the same
app and for an answer in the box used to have separate limits that could add up
to more than a minute - longer than clients such as Codex wait. Now a call has
about 50 seconds in all, and every wait takes from what is left - except a
request for the screen, which still waits up to five minutes for you.

**A call you cancel is never carried out later.** When a client cancelled a call
that was still waiting - for another agent working in the same app, for a pause in
your typing, or for your answer in the box - the server used to carry on and do
it anyway once the wait was over. Now the cancellation follows the call: the wait
stops, a question still in the box is withdrawn, and the last check before acting
refuses a cancelled call - also a request for the screen and a question to you.
A step the helper has already started finishes; for `computer_type` that is the
whole text. (`test/afbrydelse.mjs`)

**You see the agent's questions.** In the log since 30 September, 24 of 26
requests for the screen ran out unanswered, and none of the 10 other questions
in the menu bar got a yes - most likely because the orange icon was not noticed. Now a banner
says so by default, if macOS lets Computer MCP show notifications (you are asked
once; turn it off in the menu). The banner never has an Allow button - an agent
can click a banner - so clicking it only shows the question in the box (also if
the box is turned off, for two minutes), and a yes is still given only there,
with Touch ID where it takes one. A banner is removed when its question is
answered or expires. (`test/ikon-boks.mjs` 9a-9e)

**A question waits about ten minutes instead of one.** A call used to wait up to
60 seconds and then give up - and clients such as Codex cut a tool call off at 60
seconds anyway. Now the call answers after about 45 seconds with "has not
answered yet" (not a refusal), the question stays in the box for about ten
minutes, and the agent tells you in the chat. When it calls again with exactly
the same tool and arguments, your answer is collected. A yes is used once, for
exactly the action the box showed - not for another index, text or target. A
yes to one action can never be reused as a yes for the session; a yes the box
showed as "for the rest of this session" covers what it said. Requests for the screen still wait up
to five minutes as before. (`test/svar-senere.mjs`)

### Also in 0.4.0: work in apps behind yours (first planned as 0.3.0)

**A greyed-out button is no longer reported as pressed.** `computer_press` on a
disabled element answered «ok». Now it answers `disabled` and presses nothing.
Measured on Save in a save panel of an app behind: it stayed disabled, so saving
through a save panel behind your work goes through the person (or a screen loan);
Cancel in the same panel works. (`test/baggrund-mus.mjs` 8a-8c)

**A pop-up behind your work can be chosen in.** `computer_set_value` on a pop-up
button now chooses the item with that name, the way a person does: its menu opens
and the item is pressed. The menu is on your screen while that happens - in our
two-item test about 0.15 s, longer for a long menu - so it only starts when you
have not touched the keyboard or mouse for 2 seconds (otherwise `person-active`
with `idle_seconds`). If you start using them while the menu is open, before the
item is pressed, nothing is chosen; after, the answer says so
(`input_during_menu`). Two items with the same name answer `ambiguous`, a
greyed-out item `disabled`, a missing one `no-such-item`, a menu that did not
show `menu-not-seen`, a slow app `app-busy` - nothing is chosen in any of them.
The answer says how the menu closed (`menu_closed`, `closed_by`) and what the
pop-up shows now (`value_now`), never claims a menu closed that it did not see
open, and the log records that the screen was used. (`test/baggrund-mus.mjs` 7a-7e,
`test/bundet-maal.mjs` 9g)

**A web page behind your work can be filled in.** In a WebKit page (Safari's
engine) in an app behind, the agent could already read the page, press buttons
and follow links - but `computer_set_value` in a text field answered «ignored»:
the field only takes a value while it has focus. Now, when a field ignores the
value, the agent focuses that same field inside the app (nothing comes forward)
and writes again, then reads it back. Password fields on the page still never
get text. (`test/web-bagved.mjs`)

**A click reaches an app behind your window.** `computer_click` with an `app`
was sent to that app's own queue and answered «sent» - but measured, it did not
land: the app threw it away (Calculator's display stayed at 0). The click now
carries the window it is for, and it lands in an app behind the one you are in,
without moving your pointer or bringing anything forward (measured in AppKit apps;
Chromium not yet). And because it now lands, the gate judges what it lands on: the
element under the point IN that app, not whatever window happens to be on top. A
«Delete» in a covered window asks first; a point outside the app's windows is
refused; and the click is bound to the window that was judged - if another window
of the app moved there meanwhile, nothing is sent. (`test/baggrund-mus.mjs`,
`test/bundet-maal.mjs` 8a-8e, `test/e2e-forloeb.mjs`)
When macOS cannot say what is under a point (a window off screen), the gate
looks only in the window the click goes to, and if two elements cover the point
without one lying inside the other, or the search runs out of time, it does not
guess: nothing is judged, so nothing is clicked - and the answer says why and
points to `computer_press`, rather than sending the agent back to the same point.
(`test/baggrund-mus.mjs` 1d-1g, `test/bundet-maal.mjs` 8f)

**A screenshot of one app shows its windows where they are.** Measured on macOS
26.4.1: `computer_screenshot` with an `app` put the app's content in the image's
top-left corner (Calculator at (405, 516) on screen was at (0, 0) in the image).
A point read off that image and clicked landed somewhere else, and the blackout
over password fields - drawn where the field really is - sat next to the content
it was meant to cover. The capture now takes the whole display as its source, so
windows sit at their real place, also when they are behind another window.
And on a display that is not Retina (measured on a second, 1x display), the
image claimed 2 pixels per point while the content sat at 1, so the blackout
again missed the field: the image now follows each display's own scale.
(`test/billede-placering.mjs`, 6a-6c on a second display)

**A click behind never leaves a menu over your work.** Measured: now that a
click lands in an app behind, a right-click there - or a click on a pop-up
button - opened the menu on YOUR screen, and an open menu holds your mouse and
keyboard until it closes. The answer still said it had not taken the screen.
Such clicks are now refused in the background, before anything is sent (use
`computer_request_screen` first). And as a net under that: if a click behind
opens a menu anyway, it is closed at once with Escape in that app's own queue,
and the answer says a menu opened. The same holds for `computer_press` (a press
on a pop-up behind used to leave its menu open over your work until you closed
it - in every earlier version), and for keys and typing when the focus in that
app is on a pop-up. The net only acts when the screen is not lent: during a loan
a menu may open and stays open. It sends Escape only if the menu is still open,
and when it cannot tell, it says so rather than claiming the menu closed - also in
the answer the agent gets, which then does not claim that nothing came forward either. After a key it only looks when the key can open a menu
(space, return, up/down, ctrl), so ordinary keys are not slowed down.
(`test/bundet-maal.mjs` 9a-9j, `test/baggrund-mus.mjs` 5a-5i)

**A click behind that brings its app forward hands the front back.** Now that a
click lands behind, it can hit a link or a button that brings the app to the
front - and the answer said it had not taken the screen. A click now does what a
press does: the front is handed straight back, and the answer says so.
And when the click brings ANOTHER app forward that was already running - a link
that opens the browser - the front is left with it (it could be the person who
switched), but the answer says the screen was taken, unless the person clicked,
scrolled, used a modifier key or a trackpad gesture in the last 1.5 seconds (so a
switch through Spotlight or by voice can be put down to the click). (`test/giv-tilbage.mjs` 2d-2h on a machine that is not
the person's, `test/bundet-maal.mjs` 9k)

**A scroll reaches an app behind, at a point.** Measured: `computer_scroll` with
an `app` carried no point, so it was sent at the person's own pointer position -
and it did not land in an app behind ("Scrolled", with nothing scrolled). It now
takes `x` and `y` (or uses the middle of the app's front window) and carries the
window, the same way a click does, without moving the pointer. A point outside
the app's windows sends nothing; a point without `app`, or half a point, is
refused (without `app` the scroll goes where the pointer is, and that is where it
is judged). The answer says the scroll was sent, not that something scrolled.
(`test/baggrund-mus.mjs` 6a-6f, `test/bundet-maal.mjs` 10a-10e)

## 0.2.2

The first version on npm since 0.1.0. It also contains everything under 0.2.1
below: 0.2.1 was held back in its last live test on 9 October and was never
published on its own.

**It does not ask about what cannot happen.** `computer_press` first runs the
same search as a dry run. If nothing matches, more than one thing matches, or the
lookup does not answer in time, the press is refused and nobody is asked - a yes
to something that could not be pressed was a wasted consent. A click at a point
whose app cannot be identified is refused the same way. (`test/knap-ord.mjs`
11-16, `test/klik-ejer.mjs` 9a/9b)
**Read-only says read-only.** In `readonly` mode a write is refused for that
reason before the send port or the press lookup looks at the screen, so the log
gives the real reason. (`test/readonly-foerst.mjs`)
**Every menu bar question is measured in the log.** Each line where the menu bar
icon asked carries `presence`: seconds since the last keyboard or mouse input
when it was asked and when it ended (`answered` if the answer was yes), the server and icon
versions, whether the box is on, and how many agent sessions were running. Idle
time is input activity, not proof that someone saw the question.
(`test/tilstede.mjs`)
**A sound for each new question.** Each new question plays one sound - not again
if the same question is sent twice, and not when it expires. It can be switched
off in the icon's menu. (`test/ikon-lyd.mjs`)
**A box in the corner of the screen you are working on.** While an agent works,
a box in the top-right corner shows which agents are working, in which app and
what they are doing - on the screen with the window you are using, not the one
the pointer is on, and it follows you between screens. When a question waits, it
turns orange and shows the whole question - who, what, where it lands and how
long a yes counts - with the menu's own buttons: `Allow (Touch ID)` and `Deny`;
the buttons wait a second after a new question appears. Allowing still asks for Touch ID every time; for a
question longer than 280 characters, `Allow` is only in the menu. (`test/ikon-boks.mjs`)
**A screenshot of one app shows its windows where they are.** Measured on macOS
26.4.1: `computer_screenshot` with an `app` put the app's content in the image's
top-left corner (Calculator at (405, 516) on screen was at (0, 0) in the image),
so a point read off the image was clicked in the wrong place and the blackout over
password fields sat next to the content. On a display that is not Retina, the
image claimed 2 pixels per point while the content sat at 1, with the same result.
The capture now takes the whole display as its source at that display's own
scale. (`test/billede-placering.mjs`)
**A pop-up behind your work stays shut.** Measured: `computer_press` on a pop-up
button in an app behind opened its menu on your screen, and it stayed there -
holding your mouse and keyboard, so a Return chose an item in the app behind -
until you closed it. That has been so since `computer_press` existed. In the
background, a press on a pop-up, menu button or combo box is now refused before
anything is sent, and so are keys and typing when that app's focus is on one;
during a screen loan they work as before. (`test/menu-vagt.mjs`)
**A search that ran out of time no longer picks for you.** When an app answers so
slowly that `computer_find` stops before it has seen the whole app, the answer now
says `stopped_early` - before, it looked exactly like an empty app. And
`computer_set_value` and `computer_press` will not pick the one match they found
after such a search, because a second, identical field may be in the part they did
not reach: they refuse with `search-incomplete` unless you pass an `index`.
(`test/skriv-ankommer.mjs` 7-7d)
**macOS's own password signal stops typing and pasting.** A browser switches on
macOS's secure input for a password field, also when the accessibility layer only
sees the page around it. While it is on, `computer_type` types nothing - not
through the accessibility layer and not as key presses - and `computer_paste`,
which had no field check at all, now judges the field in front like `type` does:
an unknown focus or a password field is refused. The signal only ever adds a no.
(`test/skriv-ankommer.mjs` 5, 5k, 6a-6d)
**The box now actually appears.** The server starts the status app hidden, so it
cannot take your focus - and a hidden app shows no windows, so the box never came
up when the server had started it (measured 9 October: not on screen, on no
desktop). The app now makes itself visible without becoming active right before it
shows the box: the box comes up, and the app you are in stays in front.
(`test/ikon-boks.mjs` 5y; measured live: on screen, layer 25, focus unchanged)
**The whole loan question fits in the box.** A screen-loan question longer than
the 280 characters the box shows in full is refused before anyone is asked, so
`Allow` is always in the box when you are asked; `reason` has room for 248
characters. The stop button sits on its own row, so a do-it-yourself question
during a loan keeps all its buttons, and `Follow` works during a loan. `key` with
a letter, a digit or `cmd+v` writes text, so it is judged like `computer_type`,
and `computer_set_value` on the focused field also listens to macOS's password
signal. (`test/skaerm-laan.mjs` 9b-9c, `test/ikon-boks.mjs` 5r-5x,
`test/skriv-ankommer.mjs` 3t, 5t, 5r, 6e-6g, 7e)
**The screen loan is in the box, with its stop button.** While an agent has your
screen, the box says who and how many minutes are left, with `Take the screen back
now` first - also while the agent is quiet and also when the box is switched off.
The button works at once: no pause, no Touch ID, whichever question the box is
showing. Before, a quiet loan could only be seen in the menu bar. The box now sits
on the status bar's layer, so another app's floating panel cannot cover it, and
the agent is told to send you to the box. (`test/ikon-boks.mjs` 6e, 7a-7c, 4c,
5n-5p, 5r-5x, 8a-8c)
**WhatsApp by its name.** WhatsApp's name starts with an invisible character
(U+200E, on disk and in the running app), so `app: "WhatsApp"` found nothing:
starting it in the background was refused as an unknown app, and so was every
action in it. Names are now compared without invisible formatting characters,
on the server and in the helper alike - an exact name still wins, and if more
than one app fits, none is chosen and the action is refused. Once the gate has
judged a running app, everything after it is bound to that exact app: if it quits
in between, nothing happens. A name whose bundle id another running process
shares under a different name (macOS runs services such as AutoFill once per app,
under one id) is refused rather than guessed. An app without a bundle id is found by its process
for reading; acting in it is still treated as an unknown app.
(`test/usynlige-navne.mjs`, `test/bundet-maal.mjs`)
**A step during a screen loan waits for you.** If you are using the keyboard or
mouse, the step now waits up to five seconds for a pause instead of telling the
agent to call again; if you keep going, it is refused and nothing moves.
(`test/skaerm-laan.mjs` D1-D4)
**One file for Claude Desktop, and a plugin for Claude Code.** The GitHub release
carries `computer-mcp.mcpb` and its checksum; the release workflow builds it and
checks that it starts from the unpacked bundle with npm offline. The repo is a
Claude Code plugin marketplace: `/plugin marketplace add Agent360dk/computerMCP`,
then `/plugin install computer-mcp@agent360`. The plugin is pinned to the newest
version on npm and raised after each release. (`test/mcpb-start.mjs`,
`test/plugin-manifest.mjs`)
**The README shows the log as it is.** Lines from an isolated run, byte for
byte, with the chain checked. (`test/readme-log.mjs`)
**For contributors:** the five lookups a gate verdict depends on (what is in
front, what is under a point, what has focus, what a press would hit, and how
long since the last input) get fixed answers in the stand-in helper unless a
test asks for the real ones; every test the suite runs that starts a server gets
its own state folder (the manual Touch ID test deliberately does not); and the
release tooling says when it cannot tell and can be resumed after a failure.
(`test/attrap-faste-opslag.mjs`, `test/tilstand-isoleret.mjs`,
`test/release-fejlmatrix.mjs`, `test/efter-udgivelsen.mjs`)

## 0.2.1

Never published on its own - it ships inside 0.2.2. A `v0.2.0` tag exists on
GitHub from 20 September, but that version was never published to npm either;
everything below is new relative to 0.1.0.

**Typing reaches an app in the background.** `computer_type` with an `app` now
writes into the field that app has focus in and reads it back, instead of sending
keystrokes an app without a key window can drop (text sent to Finder's search
field arrived nowhere). A field that does not accept that still gets
keystrokes, and the answer says the text was not confirmed. A password field gets
nothing: `computer_type` now refuses it as `computer_set_value` always did, and
checks before every character, so a Tab in "user<Tab>password" - or a click, or a
field that moves on by itself - stops the typing at the password field.
**It says where it can be walked around.** The consent gate guards this
server's own calls; an agent with `osascript` or browser automation in its
client's allow list never reaches it. `computer_permissions` now names those
rules (Claude Code settings; other clients are not read) - only the ones that
allow anything: a wildcard or a script on stdin, not an exact command that runs
one fixed thing (on a real Mac: 22 of 127 matching rules) - and SECURITY.md says
plainly what the gate is and is not.
**A waiting question says so on screen.** Measured on a real Mac: four screen
loans expired unanswered while the icon correctly turned orange - the box on
screen only said how many agents were working, on another display. It now says
`Needs you: click the orange menu bar icon`, and moves to the screen you are
on when a question arrives (text only; the box never gets a button).
**The screen can be lent, and taken back.** Background mode kept seven tools
out of reach unless you restarted with `CMCP_BACKGROUND=0`, per server.
`computer_request_screen` now asks in the menu bar: you lend this one agent the
screen with Touch ID for at most 15 minutes, only one agent at a time. Those
tools then appear for it; each step waits while you are using the keyboard or
mouse (a step already running finishes), and `Take the screen back now` ends
the loan at once and stops a step that is still running. Setting `CMCP_BACKGROUND`
locks it out. Consent in the foreground now goes through the menu bar icon too
(Touch ID); the dialog is only the fallback when the icon is not running. A no in
the menu bar, a question already waiting, or an action too long to show in full
is a no - never a dialog instead.
**A message to a real person asks every time.** Until now, pressing Send in
WhatsApp went through in `allow` without anyone being asked. In messaging apps,
Send (pressed or clicked) and Return/Enter with any modifier now ask for that one
message, showing the recipient and the text read from the screen by the server.
A line break in `computer_type` is refused in chat apps, since it sends; in mail it
is a new line, and Cmd+Return / Cmd+Shift+D is the send. Web chats and webmail in
a browser count too, recognised by the page title (a chat on a site that is not on
the list is not recognised). The recipient is the name
above the text field; if it or the text cannot be read, nothing is sent. If what
would be sent changes after the yes, nothing is sent.
**`computer_ask_user` works in background mode.** It used to be a dialog, so
background mode refused it - and an agent that hit a password or a 2FA code
could only give up. The question now waits in the menu bar icon: the whole
request, where it lands (written by the server), and `Take me there`, so it is
the person who brings the app forward. `Done` is a signal, never a consent, and
is only accepted on this kind of question.
**You see the whole action before you allow it.** The menu bar question used to
cut the action at 200 characters and the Touch ID sheet at 80, without saying so.
The full text now sits wrapped above `Allow…` (up to 4,000 characters), the sheet
says when it is shortened, and a longer action is not asked at all.
**When an app brings itself forward, the front is handed back.** Pressing a
button or a menu item can make the app bring itself to the front: "New Finder
Window" pulled Finder over the app the person was working in, and the answer
said nothing. `computer_press` and `computer_menu` now report `took_screen`, and
when the target app took the front, it is handed straight back to the app the
person was in (`gave_back`). The front is only handed back when the change was
the app's own doing: if someone pressed a key or clicked just before, it is left
where they put it and the reply says the screen changed rather than reactivating
under their hands. And taking the screen and handing it back is no longer counted
as a clean background run - the scenario reports it as `delvist`, not proven.
`computer_launch` with `background: true` does the same: measured on a clean
Mac, six of eight apps brought themselves forward as they started, before the
hide took effect. And every `took_screen` that rested on a change of front app
was blind until now: the helper read a cached value that never updated within
one call. It now asks the accessibility layer which app has focus, each time.
**A learnings file, so the tool gets better.** `computer_learning` lets the
model write down what it learned while driving the Mac: a step that said ok and
did nothing, the route that worked instead, a refusal, a missing capability. It
appends one line to `learnings.jsonl` next to the audit log - numbers and email
addresses removed - and sends nothing anywhere. The answer holds a pre-filled
GitHub issue link the person can use to share it. The instructions sent to the
model point to it right where a step did nothing.
**A greyed-out menu item says why.** App Store and Contacts switch their menus
off when they are not the front app. `computer_menu` used to answer "the app does
not allow it in this state"; it now says the app is not in front, that this
cannot be done without taking the person's screen, and to ask them to bring the
app forward (`menu-needs-front`).
**An app that runs without a window can be opened in the background.**
`computer_launch` with `background: true` on an app that is running but has no
window (the person closed it) now asks the app to show one, as a Dock click
would, without activating it. Before, it answered "already running" and left
nothing to reach. An app that already has a window is left exactly as it is.
**A field without a name can be picked.** `subrole` (e.g. AXSearchField) and
`index` (its number in the list `computer_find` returned) pick one element.
`computer_set_value` no longer guesses with `first` when several fields match:
in Finder the first text field can be a file name.
**An app's own door, opened from behind.** `computer_open` reaches an app whose
window is covered or that will not act from behind, through the app's own URL
rather than its window: `play_track` (a Spotify track), `open_chat` (a WhatsApp
chat, with no pre-filled text), `open_app`. You give an intent and one parameter,
never a URL; the server builds a fixed, validated URL for it, and `file:`,
`shortcuts:`, `osascript` and anything else are refused. It carries navigation
only, never a send. Its input safety is proven; its effect on the real apps is
not yet measured on a Mac that has them.

**The safety fixes, first.**
The per-app lock now fails closed: if it cannot be taken for any reason other
than another agent holding it, the action does not happen (before, a lock-
infrastructure error let two agents write over each other - the very thing the
lock exists to stop). 0.1.0's redaction could fail open: if painting
over a password field failed, the unpainted image was used. It now fails
closed, and the whole image is blacked out when the scan runs out of time.
Password managers are left out of the capture itself, not just painted over.
A coordinate click, drag or scroll is judged by the app that owns the point
under it - including every window stacked above that point - and that owner is
checked again right before the action, after any wait. Arguments a tool does
not take are refused, so a field the tool ignores can no longer steer the
consent gate. If the audit log cannot be written, write actions are refused.
Every log line carries the id of the call it belongs to. Four places wrote text
the model chose into the log verbatim - a value inside a list, an argument name
the tool does not have, an unknown tool's name, and an error message that
repeated what the model wrote. They are fingerprinted now. The log's chain shows
a removed or edited line; it is not a signature, and the docs now say so.

**It can record the screen.** `computer_record` records one display to a video file, for a
person to watch afterwards - a tutorial, a demo, proof of what an agent did. Starting asks every
time (refused in read-only mode), and can be approved from the menu bar icon; stopping never asks.
Only password managers are left out of the recording, including ones opened while it runs (one opened
mid-recording can be visible for a moment); everything else is recorded as it looks - password fields are not blacked out as they are in screenshots. The
answer is a file path: the server never reads the file back. It stops on its own at its time limit
and when the server that started it ends. If the list of apps to leave out cannot be checked for two
seconds, or a password manager cannot be kept out, it stops rather than keep filming. Every ending is
written to the audit log with the file and the reason; when the server itself is ending, it writes
that it is leaving and the helper finishes the file on its own. A server killed outright cannot write
anything. Needs macOS 15.

**Consent, as it actually works.** `allow` is the default, so an agent can be
left running. Password managers ask every single time, in every mode (corrected
in 0.4.1: in background mode they are refused). Terminals
and editors ask once per app per session. Quitting, closing a window, switching
Space and destructive-looking menu items ask every time. Several pages said
otherwise; they now match the code, and a test derives the forbidden phrasings
from the code so they cannot drift back.

**A box on the screen, and a question you can answer.** While an agent works, a
small box sits in the top right of the screen the pointer is on: which agent,
what it is doing right now, a Follow button that opens a live window, and a
picker when several run at once. It never takes focus - measured, after a
finding that merely *launching* the status app stole the front window. When
something needs a person, the question waits there and is answered with Touch
ID: bound to a one-time number, over the same socket connection it came in on,
with a deadline enforced on both sides. Password managers, an unknown target
app and an unredacted screenshot can never be approved that way. An agent
cannot press anything in the icon, including by clicking its coordinates -
macOS is asked who owns that point first.

**One agent at a time in each app.** Measured with two real servers typing into
the same window: the two texts were interleaved character by character, 153
switches in 160 characters, and both servers reported success. There is now a
lock per target app, held across processes. Two agents in *different* apps still
run at the same time. The loop guard counts across every agent on the machine
too - it used to count per process, which on a machine with fifteen open chats
meant ten identical clicks each, not ten in total.

**A screenshot went from 86 seconds to 1.3.** Not the capture - the redaction,
which walked every visible app's accessibility tree looking for password
fields; one Electron window alone took 54 seconds of it. It now only scans what
the image actually covers, and if it still runs out of time the whole window is
blacked out rather than risk leaving a password visible. macOS' own search API
turned out to be unsupported by those apps (error -25213).

**Everything that gets cut now says so.** A field value cut at 200 characters, a
tree walk that ran out of time, a text answer over the limit. The audit log
distinguishes `verified` (we read it back), `performed` (the app did it) and
`sent` (delivered, outcome unknown), says UNKNOWN rather than "intact" when it
cannot be read, and detects a removed *tail* - the chain alone could not, and
an anchor that only remembered the last line was reset by the next write.

**Measured limits, written down rather than wrapped up.** Keystrokes do not land
in a Chromium window that is not focused: the helper reports `typed: 21` and the
text arrives nowhere. Web page content is not in the accessibility tree at all -
zero web areas in two different Chromes - while Electron apps expose everything
(4.000 nodes, 1.434 texts in one window). So: inside a web page, use a browser
tool; inside an app, use this one.

**The server now tells the model its rules** - 34 lines, sent at startup - so it
picks the quiet route from the first call instead of learning it from refusals.

**It runs in the background, and that is the default.** What used to make that
impossible was that «takes the screen» was a property of a tool's *name*. It is
not - it is a property of the *delivery*. An event sent to the global input
stream lands in whatever window you are using; the same event delivered into one
app's own queue does not.

- **`app` on `computer_type`, `computer_key`, `computer_scroll` and
  `computer_click`.** With it the event goes into that app's queue
  (`CGEvent.postToPid`). Measured on a machine while someone was working on it:
  the text arrived in the app, the pointer stayed where they had left it, and
  the front window did not change. Clicks and scrolls take the same route and
  have not been measured that way - a mouse event carries no window number.
- **`took_screen` on every one of those four answers**, derived from what the
  server did rather than from what happened around it. The first version was
  measuring the person: it read the pointer position before and after on a
  machine where they were using the mouse. It is also in the audit log.
- **Naming the app is refused if that app is the one you are working in.** The
  quiet route is only quiet when the target is somewhere else.
- **The audit chain is written under a file lock.** Before this, each server
  process kept its own idea of where the chain left off, so two of them writing
  at once broke it - and `computer_audit` told you a line had been removed when
  none had. Breaks are now classified by position: everything after the first
  locked line must verify.
- **Dangerous key combinations ask.** `cmd+q`, `cmd+w`, `cmd+delete` and the
  rest do what `computer_quit` does, and that tool has always asked.
- **Twenty of the twenty-eight are offered in background mode**, eight of them
  writing. `computer_launch` takes `background: true` and starts the app behind
  what you are doing. `CMCP_BACKGROUND=0` adds the nine that cannot be made quiet.

**The menu bar.** A large part of macOS has no button on screen at all: File >
Export, Edit > Find, Format > Font. Without menus an agent can see those actions
and not reach them, which was the biggest single gap between what a person can
do on a Mac and what an agent could.

- **`computer_menus`** (read) returns the whole menu bar flattened to paths,
  with whether each item is enabled and its keyboard shortcut. Measured on
  Chrome: 301 items. The titles come back in the system language, which is
  exactly why reading beats guessing - on a Danish Mac the path is
  `Arkiv > Udskriv…`, and an English guess simply misses.
- **`computer_menu`** (write) chooses an item by its full path. It goes through
  the accessibility API, so like `computer_press` it reaches a window behind
  another one and never moves the pointer. Always the whole path: "Delete"
  exists in several menus.

**Menu items that look destructive ask every time, in every mode** - delete,
clear, erase, reset, trash, quit, in English or the system language. That is a
word match and can be wrong in both directions, so the dialog shows the full
path and says so; the person decides, not the word list. Mutation-proven:
remove the flag from the gate's chain and the guard goes red with
`asked=false allow=true`.

**Several displays.** `computer_screenshot` captured `displays.first` silently,
so on a Mac with three screens two thirds of the desktop was invisible with no
error. Measured and fixed: `computer_displays` (read) lists them with a stable
id, `displayId` selects one, and every screenshot answer now says how many
exist, which one it took, and where that screen starts on the desktop - without
that offset a click computed from a secondary display lands 1920 points away,
on another monitor. The display *index* is not a stable handle: it was measured
changing inside a single run, seconds apart. Use the id.

**Two tools that do not take over your screen.**

- **`computer_press`** fires an element's own accessibility action instead of
  simulating a click. It works while the window sits *behind* another one and it
  never moves the human's pointer - so an agent can finish a form while you keep
  working in a different app. Two or more matches is a refusal, not a guess.
- **`computer_find`** locates elements by role, title or substring and returns
  their frame and centre **in points**, which is the unit `computer_click` takes.
  No scale conversion, unlike a coordinate read off a screenshot.

Both were already implemented in the Swift helper and had simply never been
exposed. The website documented `computer_find` before it existed; that is fixed
in the only honest direction.

**The consent gate now judges the right app.** `computer_press` names its target,
and that name is what the always-ask rule sees. Without it, pressing "reveal
password" in 1Password would have been judged against whatever window happened to
be frontmost, and the gate would never have fired. `test/claims.mjs` claim 5
covers it, and the test is mutation-proven: revert the fix and it goes red.

**The audit log can tell agents apart.** Every line now carries a per-server
`session` mark, and `CMCP_CLIENT=<name>` puts a readable name on it. A second
chat is a second process writing to the same log; without the mark, "everything
is written down" was only true for the first one. `test/concurrent.mjs` runs two
servers through 50 interleaved writes: zero torn lines, both identifiable.
Also mutation-proven.

**Everything else a person can do at the machine.** Four gaps closed the same
day, and each one turned out to be smaller than it looked:

- **`computer_space`** switches desktop. macOS gives every full-screen window
  its own desktop, so a window an agent could not find was often simply on
  another one. It is the one tool here that deliberately moves what you are
  looking at, so it asks every time, in every mode, like quitting an app. If the
  system shortcut for switching desktops is off it says so and sends nothing
  rather than pressing a dead key, and it reports whether the desktop actually
  changed by comparing the windows on screen before and after.
- **`computer_drag`** drags a file, a row, a slider. Two details decide whether
  a drag works at all: the events must be `leftMouseDragged` and not
  `mouseMoved` - send "moved" while the button is down and the app sees a
  hovering cursor, not a drag - and it needs intermediate steps with the button
  held for a moment first, or Finder and most lists ignore it entirely. It
  reports that the drag was *sent*, never that it was accepted.
- **The Dock and the status icons** - Wi-Fi, the clock, the battery, every app
  in the Dock - were invisible, and not because they are special. They live
  *outside any window*, and the search only ever walked down through windows.
  Measured: the Dock has zero windows and 32 dock items hanging off the
  application itself; Control Center has zero windows and nine menu bar items.
  Three lines: when an app has no windows, start from the application. Nothing
  changes for apps that have them.
- **Save / Don't Save sheets** are reachable: the sheet comes back as
  `AXSheet`, its buttons carry a centre and a `pressable` flag, and searching
  for the words "Don't Save" returns exactly that one button. In read-only mode
  pressing it is refused - a sheet can throw your work away on your behalf.

**Three ways a secret could have escaped, all closed.**

- Redaction painted at **raw global coordinates**. Rectangles arrive in global
  points but an image starts at its own screen's corner, so on any display that
  does not begin at (0,0) the black box landed in the wrong place - leaving the
  password visible while blacking out something harmless. Measured on a machine
  whose screens sit at (-1920,27) and (-3840,27). It became reachable the same
  morning `displayId` made a secondary display selectable: a new capability woke
  a sleeping bug.
- The **audit log wrote secrets in the clear**. Only a short list of key names
  was masked, so the same secret survived verbatim under `contains`, `title` and
  anything nested. The first fix added more names and its own test failed it
  immediately: a list of dangerous names is a denylist and always has a hole.
  Inverted - only fields that describe *what was done* (app, role, menu path,
  key chord) are logged verbatim; every other string becomes a salted
  fingerprint, at any depth, including under names we have never seen.
- **An unredacted screenshot counted as a read.** `redact: false` was just an
  argument on a read-tier tool, so in read-only mode - the mode you choose when
  you want nothing touched - a model could ask for an image with the password
  fields visible and nobody was asked. It now raises the call to a write and
  requires consent in every mode.

**`computer_ask_user` skipped the gate entirely.** It was hidden from the tool
list in read-only mode, and hidden was mistaken for refused. The list filters;
the call handler looks up by name. Any client with a cached list could call it
and raise a dialog on the person's screen in the one mode that promises nothing
will be touched. It is now judged on mode, through the same refusal and audit
path as everything else.

**A loop guard.** An agent that cannot see why it is stuck does the same thing
again, and on a computer server every retry is a real click on someone's real
machine. The same write repeated more than ten times in a minute is refused, and
the refusal says what it saw and asks for a screenshot - sight is what a stuck
agent is missing. Scrolling, key presses and typing are exempt, because doing
those ten times is simply what a person does: a guard that fires on legitimate
repetition is worse than no guard, since the next person just turns it off. Both
directions are measured.

**The tests stopped needing your screen.** Consent used to be provable only by
showing a real dialog, so the tests that cover the gate were opt-in and
therefore almost never ran - while on this machine 323 dialogs were raised over
two days, 274 of them timing out unanswered, nearly all from test runs. The
asker is now injectable: the tests drive the real gate, the real call and the
real answer parsing through a stand-in, so they run every time and show nothing.
Exactly one fact still needs a real dialog - that macOS itself gives up after
`giving up after N` - and that is one box for two seconds, at release.

The same change fixed two things nobody had noticed: the tests were clicking at
(5,5), the Apple menu, whenever the gate failed, and they had written 539
entries into the user's own audit log - a log whose entire job is to answer
"what did the agent do on my machine".

**Two promises were never actually proven.** That the value of a secure field
never leaves the helper, and that `set_value` refuses to write into one, were
both skipped on every run: they measured whatever happened to be on screen, and
a password field rarely is. The tests now put up their own, in a fully
transparent window. Mutation-proven - without the guard the tool wrote into the
password field.

**The front page promised a signature we do not have.** It said the package
ships a *signed* universal binary; `codesign -v` says "code object is not signed
at all". It carries the ad-hoc signature macOS needs to run it, nothing more.
Corrected in all three places, with a test that now fails the build if any
surface claims otherwise. Real signing and notarization need a paid developer
account and are on the wishlist.

**It runs in the background by default.** Thirteen of the twenty-eight
tools can take over your screen - moving the pointer, sending key presses,
bringing an app forward, launching or quitting one, switching desktop, and
raising a consent dialog of our own. Out of the box those thirteen do not
exist: they are not offered, and calling one by name anyway is refused, because
hidden is not the same as refused. What is left is the quiet route - read the
accessibility tree, then act on it with `computer_press` or
`computer_set_value`, which reach a window behind another one and leave the
pointer where you put it.

A dialog would itself take the screen, so anything that would need one is
refused rather than asked - in `ask` and in `allow` alike. The refusal goes back
to the model, which puts the question in the conversation instead of on your
screen. Set `CMCP_BACKGROUND=0` if you want the other thirteen, and a typo
leaves you protected rather than exposed.

The honest limit, in the same breath: this is a promise about what *we* do.
Press a button and the app may open a window of its own. That is its choice.
And macOS has dialogs we cannot switch off - Gatekeeper the first time, and its
own screen-recording reminder.

**Still shared, and said out loud:** two servers driving coordinates at the same
moment share one pointer and one focused window, and nothing locks between them
yet. Use `computer_press` for background work.

## 0.1.0

First release. Twelve tools, three guarantees, each with a test that has been
mutation-checked:

- Secure text fields and password-manager windows are painted black on the bitmap
  **in memory**, before the PNG is written. Native fields expose the role
  `AXSecureTextField`; fields in a web page expose role `AXTextField` with the
  *subrole* `AXSecureTextField`. Both are checked - checking only the role would
  let every browser password box through.
- No write action happens until a human says yes. Password managers and terminals
  ask every single time, even in `allow` mode. An unanswered dialog refuses.
- Every call lands in an append-only log at mode 0600. Typed text is stored as a
  length and a SHA-256 prefix, never in clear.

macOS 14+. No account, no API key, no model inside it. MIT.
