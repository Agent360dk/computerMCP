#!/usr/bin/env node
/**
 * Computer MCP by Agent360
 *
 * En MCP-server der lader en agent styre en Mac - men kun gennem tre spaerrer:
 *
 *   1. Hemmeligheder sloeres i selve optagelsen, foer billedet findes som fil.
 *   2. Ingen skrivende handling sker foer et menneske har sagt ja, og
 *      adgangskode-bokse og terminaler spoerger hver eneste gang.
 *   3. Alt skrives i en revisionslog der ikke kan redigeres bagud.
 *
 * Der er ingen indre sprogmodel og ingen API-noegle. Den model brugeren
 * allerede betaler for, styrer; vi laegger kun haenderne til.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { readFileSync, unlinkSync, existsSync, mkdirSync, appendFileSync, watchFile, statSync } from 'fs';
import { spawn } from 'child_process';
import { join, dirname } from 'path';
import { tmpdir, homedir } from 'os';
import { randomUUID } from 'crypto';
import { fileURLToPath } from 'url';

import { TOOLS, TOOL_BY_NAME, describe } from './tools.js';
import { spoergOmGoerSelv, laanSkaermen, tagMaaling, iHandling, handlingVenterStadig, kaldAfbrudt, restMs, stopAlleKald, kaldStoppet, afbrudtGrund } from './godkend.js';
import { BESKED_APPS, beskedSlags, WEBMAIL, WEBCHAT, SENDE_ORD, tastSender, saetLaan, laanAktivt, laanTilTid, baggrundLaast, laanOejeblik } from './policy.js';
import { TIER, ALWAYS_ASK_APPS, SPOERG_PR_SESSION, decide, currentMode, tilstandAdvarsel, rensBudget, askHumanToDo, askTimeout, skaermVentetid, skaermUdenSpoergsmaal, menuSerFarlig, tastSerFarlig, baggrund, TAGER_SKAERMEN, KAN_STILLES, MANGLER_FOR_STILLE, kaldErStille, tagerSkaermen, resetSession, glemSessionsProgrammer, isSessionGranted, sessionsProgrammer } from './policy.js';
import { callHelper, HelperError, helperPath, frontmostBundleId, resolveBundleId, resolveApp, resolveAppStrict, afbrydSkaermKald, stopOgVent, nedlukningIGang } from './helper.js';
import { record, scrubArgs, kendNoegler, fingerprint, AUDIT_PATH, noterVentende, ventende, KOE_PATH, kaedenHolder, SESSION, loggenKanSkrives, iKald } from './audit.js';
import { medProgramLaas } from './programlaas.js';
import { taelOgTael } from './sloejfe.js';
import { statusStart, statusHandling, statusFaerdig, statusKlient, startIkon, STATUS_IKON_ID, statusVenter } from './status.js';
import { startVagt } from './vagt.js';

// ⛔ 0.4.2 (F8): CMCP_BUDGET_SEK renses FOER det foerste hjaelperkald - alle kald arver process.env.
//    Linjen til mennesket skrives sammen med startlinjen nederst.
const BUDGET_ADVARSEL = rensBudget();

/// ⛔ Den saetning der laerer modellen at bruge den stille vej.
///
///    Et vaerktoej der bare siger «Typed 10 characters» giver modellen ingen
///    grund til at navngive programmet. Svaret skal sige hvad der skete med
///    MENNESKETS skaerm, hver gang - saa vaelger den selv rigtigt naeste gang.
/// ⛔ FUNDET AF ANDET MODSTANDER-REVIEW 21/9: `stilleNote` siger «see
///    took_screen in the log» - og feltet blev aldrig skrevet i loggen.
///    MAALT: 0 af 3.824 linjer indeholdt det. Og `Skaerm.swift`s egen
///    begrundelse var at «daekningen kan goeres op pr. program» - hvilket
///    ikke kan lade sig goere fra en log der ikke har tallet.
/// ⛔ KONSULENTEN 22/9: loggen skrev `outcome: ok` om baade «vi sendte det»
///    og «det virkede». Om natten er det forskellen paa at vide og at tro.
///    Hjaelperen VED det i nogle tilfaelde (set_value laeser vaerdien tilbage,
///    press udfoerer elementets egen handling) og ved det ikke i andre (et
///    museklik baerer intet svar). Det staar nu i loggen som `effect`:
///      verified  - vi har laest efter, og det skete
///      performed - programmet udfoerte handlingen og svarede
///      sent      - vi afleverede den; om den virkede, ved vi ikke
function medEffekt(res, effekt) {
  Object.defineProperty(res, '__effekt', { value: effekt, enumerable: false });
  return res;
}

/// R34-R35 (Astra, maalt): et langt fejlsvar skar statusfelterne (menu_closed, took_screen, value_now) af ved
/// loftet, og en lang VAERDI blev skaaret midt i strengen (ugyldig JSON). Nu, i den raekkefoelge der skal til:
/// lange strenge afkortes (hele tegn, ogsaa emoji) - saa listerne - saa elementet. JSON skaeres aldrig.
function ekstraTekst(extra, loft = 1200) {
  const lister = ['items', 'matches'];
  const kort = (v, n) => typeof v === 'string' ? ([...v].length > n ? [...v].slice(0, n).join('') + '…' : v)
    : Array.isArray(v) ? v.map(x => kort(x, n))
    : (v && typeof v === 'object') ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, kort(x, n)])) : v;
  let ud = Object.fromEntries(Object.entries(extra).filter(([k]) => !lister.includes(k) && k !== 'element'));
  if (extra.element !== undefined) ud.element = extra.element;
  for (const k of lister) if (Array.isArray(extra[k])) ud[k] = [...extra[k]];
  const tekst = () => JSON.stringify(ud, null, 2);
  if (tekst().length > loft) { ud = kort(ud, 80); ud.values_cut = true; }
  while (tekst().length > loft && lister.some(k => Array.isArray(ud[k]) && ud[k].length)) {
    for (const k of lister) if (Array.isArray(ud[k]) && ud[k].length) { ud[k].pop(); ud[k + '_cut'] = true; }
  }
  if (tekst().length > loft && ud.element !== undefined) { delete ud.element; ud.element_cut = true; }
  if (tekst().length > loft) ud = kort(ud, 20);
  return tekst();
}

function medSkaerm(res, r) {
  if (r && typeof r === 'object' && r.took_screen !== undefined) {
    Object.defineProperty(res, '__tookScreen', { value: !!r.took_screen, enumerable: false });
  }
  return res;
}

/// Et vindue som tekst: én linje pr. element der siger noget, rolle foran.
///
/// Loft og afkortning er kopieret fra browser-mcp's `get_page_content`, fordi
/// det er dens AERLIGHEDS-politik der skal kopieres, ikke dens mekanik: et
/// svar der blev kappet, SIGER det - og hvor meget der var.
const TEKST_LOFT = 30000;
function somTekst(noder, r) {
  const linjer = [];
  for (const n of noder) {
    const t = n.title || n.value || n.desc;
    if (!t) continue;
    const rolle = String(n.role || '').replace(/^AX/, '');
    // Et felt der blev klippet, siger det - samme regel som loftet nedenfor.
    const klip = n.value_cut && n.value === t ? ` [cut: 200 of ${n.value_chars} characters]` : '';
    linjer.push(`${rolle}${n.secure ? ' [secure]' : ''}: ${String(t).replace(/\s+/g, ' ').trim()}${klip}`);
  }
  const hoved = `${noder[0]?.app || 'app'} - ${linjer.length} elements with text, out of ${noder.length} read.`;
  let krop = linjer.join('\n');
  const iAlt = krop.length;
  let hale = '';
  if (iAlt > TEKST_LOFT) {
    krop = krop.slice(0, TEKST_LOFT);
    hale = `\n\n[cut: ${TEKST_LOFT} of ${iAlt} characters. Narrow it with computer_find, or ask for format: 'json' with a lower limit.]`;
  }
  // ⛔ ASTRA, runde 1 (23/9): hjaelperen svarer `stopped_early`, `slow_lookups`
  //    og en note naar traeet kun blev LAEST DELVIST - og serveren tabte dem
  //    paa gulvet. Et afkortet svar der ikke siger det, er praecis den fejl
  //    vi lige har rettet tre andre steder.
  if (r?.stopped_early || r?.slow_lookups) {
    hale += `\n\n[INCOMPLETE: ${r.note || 'the walk did not finish'}]`;
  }
  if (noder.length >= (r?.count ?? noder.length) && linjer.length < 15) {
    hale += '\n\n[Little text came back. In an Electron app the tree can still be building after it is switched on - read it again in a second.]';
  }
  return `${hoved}\n\n${krop}${hale}`;
}

function stilleNote(app, r) {
  if (app) {
    // ⛔ FUNDET AF MODSTANDER-REVIEWET 21/9. `Args` i hjaelperen ignorerer
    //    ukendte flag i stilhed, saa en AELDRE hjaelper tager imod `--app`,
    //    sender i den globale stroem - og svarer uden `took_screen`.
    //    `undefined` er falsy, saa den her linje sagde «the pointer stayed
    //    where the person left it» om et tastetryk i menneskets eget vindue.
    //    Samme fejlklasse som vendor-binaeren kl. 14.20: en groen kilde og en
    //    gammel artefakt. Et manglende felt er IKKE et nej.
    if (r === null || typeof r !== 'object' || r.took_screen === undefined) {
      return ' The helper did not report whether it took the screen, which means it is too old to know about `app`'
           + ' - so this went to the global input stream. Rebuild it with scripts/build-release.sh.';
    }
    // R30 (Astra): kunne menukontrollen ikke laeses, vides det ikke, om noget kom frem - saa siges det ikke.
    return r?.took_screen
      ? ` It still took the screen: ${r.why || 'see took_screen in the log.'}`
      : r?.menu_check === 'unknown' ? ' The pointer stayed where the person left it.'
      : ' The pointer stayed where the person left it and nothing came to the front.';
  }
  return ' This went to the global input stream, so it landed in whatever window the person is using.'
       + ' Pass `app` next time to deliver it into that app\'s own queue instead.';
}

const PKG = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8'));

/// Laeringsfilen ligger ved siden af revisionsloggen (samme mappe, samme ejer).
const LAERING_PATH = join(dirname(AUDIT_PATH), 'learnings.jsonl');
/// En laering beskriver et trin, ikke menneskets indhold: tal (telefon, kort,
/// CPR) og mailadresser fjernes, foer noget skrives. Loft paa laengden.
function rensLaering(t, loft = 600) {
  return String(t ?? '').replace(/\s+/g, ' ').trim()
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\+?\d[\d ,.\-]{4,}\d/g, '[number]')
    .slice(0, loft);
}

/// Taeller identiske skrivende kald. Se noten ved kaldstedet for hvorfor
/// graenserne ser ud som de goer.
const SLOEJFE_GRAENSE = 10;
const SLOEJFE_FRI = new Set(['computer_scroll', 'computer_key', 'computer_type']);

function sloejfeTjek(name, args, tier) {
  if (tier === TIER.READ) return null;
  // ⛔ `computer_key` er fri for sloejfe-vaernet fordi pil-ned tyve gange er
  //    legitimt. `cmd+delete` tyve gange er det ikke.
  if (SLOEJFE_FRI.has(name) && !(name === 'computer_key' && tastSerFarlig(args?.combo))) return null;
  // ⛔ FABLE (23/9): taelleren laa i ÉN proces' hukommelse, og der koerer 15
  //    servere paa maskinen - én pr. aaben chat. «Ti ens kald i minuttet» var
  //    i virkeligheden 150. Den taeller nu paa tvaers (se sloejfe.js).
  const antal = taelOgTael(name, args);
  return antal > SLOEJFE_GRAENSE ? antal : null;
}

/// ⛔ FABLE (23/9): browser-mcp sender ~60 linjers vejledning med til klienten;
///    vi sendte NUL. Modellen laerte derfor vores regler af afslag - én ad
///    gangen, midt i en opgave. Det er baade dyrt og daarligt: en model der
///    faar reglen paa forhaand, vaelger den stille vej fra foerste kald.
const VEJLEDNING = `Computer MCP drives this Mac through the accessibility layer, for someone who is
using the machine at the same time. Two rules decide almost everything:

1. NAME THE APP. \`computer_type\`, \`computer_key\`, \`computer_scroll\` and
   \`computer_click\` take an \`app\`. With it, the event goes into that app's own
   queue: the pointer stays where the person left it, nothing comes to the
   front, and it works on a window behind the one they are in (a click is bound
   to that app's window at the point; measured in AppKit apps). Without it, the
   event goes to the global input stream and lands in whatever they are typing
   in - so in background mode (the default) it is refused.

2. FIND, THEN PRESS. The proven quiet route is \`computer_find\` to locate the
   element and \`computer_press\` or \`computer_set_value\` to act on it. These
   fire the element's own accessibility action, which works while the window is
   behind another one. Measured 23 Sep: keystrokes do NOT land in a Chromium
   window that is not focused, so for anything Chromium-based, use this route.

When a step did nothing - the next route (measured 27-28 Sep):
- The text is in a search field, but nothing was searched (WhatsApp, App Store):
  \`computer_set_value\` sets the value without the app noticing. Press the field,
  then \`computer_type\` into it - that is real typing, and the app reacts.
- \`computer_press\` said ok and nothing changed (a sidebar in App Store or System
  Settings): the app ignores presses there from behind. Find the same action in
  its menus with \`computer_menus\` - System Settings has every page under View.
- A menu item is greyed out, code \`menu-needs-front\`: this may be because the
  app only enables it while it is in front - which cannot be done from behind.
  Tell the person and let them bring it forward; do not keep pressing it.
- The app runs but has no window: \`computer_launch\` with \`background: true\`
  asks it to show one; if the app pulls itself forward the front is handed back.
- Nothing is found in an app you just saw: check \`computer_windows\` - the
  window may have been closed.
- \`computer_find\` finds nothing anywhere in an app that draws its own controls
  on a canvas (some games, some plotting tools, some remote-desktop windows):
  take one \`computer_screenshot\` of that app only, describe what you see, and
  hand the step to the person with \`computer_ask_user\` - do not guess
  coordinates from the image yourself. A canvas is also where the accessibility
  layer cannot black out a password field, so the person - never you - decides
  if that screenshot is safe to take.
- Whichever it was, write it down with \`computer_learning\`: the route that
  failed and the one that worked. That is how this tool gets better.

What you will be refused, and why:
- anything that would take the screen while in background mode - the person is
  working; use the route above instead. The one exception: computer_set_value on
  a pop-up button shows its menu for a moment, only after 2 s without input from
  the person, and says so in the answer
- the app the person is using right now - a step waits (up to about 40 seconds)
  and carries on if they leave it; if they are still there, it answers "Waiting".
  Call it again later or target another app
- anything that writes (also starting a recording or an unredacted screenshot),
  for two minutes after the person chose "Stop all agents now" in the icon - it
  answers "Stopped". Do not call it again, and do not carry on by yourself when
  the two minutes are over: ask them in the chat what they want first
- password managers and Keychain: refused in background mode (the default);
  with CMCP_BACKGROUND=0 they ask every single time
- an unredacted screenshot: that is the person's decision, never the model's
- the Computer MCP status icon itself: it is their control surface

When something needs a human, do not give up - ask. This tool drives what a person
can reach by hand, but some steps stay theirs to take: a login or password, the
go-ahead to send a message to a real person, or something macOS only lets a person
do. When you hit one, say plainly what you need and ask the person to take that
step - \`computer_ask_user\` puts the question to them and returns their answer. In
background mode it waits in the Computer MCP box in the corner of their screen and
under the menu bar icon: name the \`app\` whose field you
prepared, and the person brings it forward themselves, does it, and chooses Done;
in the foreground it is a dialog. If the icon is not running it is refused - then
say in your reply what you need instead of trying to force it. You never type a
password yourself - the person types any secret, and \`computer_type\` refuses
password fields. If a step genuinely needs the screen - dragging, moving the
pointer, bringing a window forward - ask for it with \`computer_request_screen\`
and say why; the person lends it for a few minutes, and you hand it back with
action "release" as soon as you are done. Sensitive write
actions that go through the menu-bar consent icon are listed by \`computer_pending\`
and approved there. A question waits about 45 seconds; if the person has not
answered by then you get "has not answered yet" - the question stays in the box
for about ten minutes. Then tell the person in the chat to look at the box in the
corner of their screen, and call the same tool again with exactly the same
arguments to collect the answer. Handing back "I can't" before you have asked is
the one wrong move; never work around a refusal.

Reading: \`computer_inspect\` answers as text by default. If it says INCOMPLETE
or [cut: ...], the answer is PART of the tree - narrow it with \`computer_find\`
rather than trusting what came back.

Web pages in Google Chrome (also Edge, Brave, Arc, Vivaldi, Opera): this server sees inside them
too - headings, links, text fields with their values, and password fields as
secure, so they are blacked out in screenshots (measured 5 Nov on Chrome 156:
a test page went from 0 page elements to 6, its password field among them as
secure; the scan of a heavy everyday Chrome took 0.14 to 0.54 s). Chrome builds
that content in the background the first time it is asked, which takes 3 to 15
seconds; a search that finds nothing while a Chrome page is not readable yet says
so (\`tree_building\`), and until it is built, that Chrome window is blacked out
whole in screenshots. Read again before you conclude a page is empty. Password
managers inside a browser (the browser's own password page, a known web vault or
password-manager extension) are never returned, typing there is refused, and a click
there is refused, with or without an app named, and nobody is asked:
an answer that says skipped_password_pages, password_page or denied left one out on
purpose - do not try to read or click it another way; ask the person instead.
When a browser tool is also in this session (Browser MCP's browser_*), let it do
the work inside pages, and take over where it is refused: Chrome blocks EVERY
extension on Chrome Web Store and its developer console ("The extensions gallery
cannot be scripted"). The browser tool can still navigate there and list its
tabs. Find that window by its tab group: the window title contains the group's
name, in Chrome's own interface language (measured once by hand; if it is not
there, list the windows), and browser_list_tabs reports it as "session". That
name is the link between the two tools.

The web: when a step needs a web page, use the Chrome the person normally uses -
the profile whose windows are open, signed in to their accounts - not Safari, a
new profile or another browser, unless they ask for one. \`computer_windows\`
with app "Google Chrome" shows its windows. If you cannot tell which profile the
task belongs to - windows from several are open, or the titles do not say - ask
the person once with \`computer_ask_user\` - never pick one yourself. This server
reads Chrome pages through the accessibility layer, but Browser MCP works inside a page far better (the page itself,
with the person's sign-ins), so if Browser MCP's tools (browser_*) are in this session, let them do
the work inside the page - they work in the Chrome profile where their extension
is installed, which browser_about names, so check it is that same profile - and
keep this server for what is outside it: the file picker, an OS dialog, another
app. If they are not here and the task is mostly inside web pages, tell the
person once that Browser MCP does that (https://browsermcp.dev, by the same
maker: a Chrome extension plus \`claude mcp add --scope user browser-mcp -- npx @agent360/browser-mcp@latest\`).
Do not install it yourself.

Everything is written to an append-only audit log with a rolling chain.`;

const server = new Server(
  { name: 'computer-mcp', version: PKG.version },
  // ⛔ 0.4.2 (F2.1): en CMCP_MODE der ikke kunne forstaas, koerer read-only. Modellen faar det at vide
  //    her, saa den kan sige det til mennesket i stedet for at undre sig over de manglende haender.
  { capabilities: { tools: { listChanged: true } },
    instructions: VEJLEDNING + (tilstandAdvarsel() ? `\n\n${tilstandAdvarsel()} Tell the person this once.` : '') }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  // I readonly-tilstand vises de skrivende vaerktoejer slet ikke. En model der
  // kan se et vaerktoej, proever det - og et afslag pr. kald er stoej for
  // brugeren. Er tilstanden readonly, findes haenderne ikke.
  tools: TOOLS
    .filter(t => currentMode() !== 'readonly' || t.tier === TIER.READ)
    // ⛔ I baggrunds-tilstand skjules KUN dem der ikke kan goeres stille.
    //    Foer 21/9 blev alle tretten skjult, og saa var baggrund et produkt
    //    med halvdelen af haenderne skaaret af. De fire der kan tage et `app`,
    //    tilbydes nu - modellen faar besked om at navngive programmet, og saa
    //    virker de uden at nogen maerker det.
    .filter(t => !baggrund() || !TAGER_SKAERMEN.has(t.name) || KAN_STILLES.has(t.name))
    // 2/11: med CMCP_SCREEN_ASK=0 maa beskrivelsen ikke bede agenten sende mennesket hen til en Allow-knap, der ikke kommer.
    .map(({ name, description, inputSchema }) => ({ name, inputSchema,
      description: name === 'computer_request_screen' && skaermUdenSpoergsmaal() ? SKAERM_UDEN_SPOERGSMAAL : description }))
}));

function textResult(obj) {
  return { content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }] };
}
function errorResult(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/// Skaermoptagelsen der koerer lige nu (hoejst én pr. server).
///
/// Hjaelperen er en kortlivet proces for alt andet; en optagelse maa leve fra
/// «start» til «stop». Den holdes her, og hjaelperen standser selv hvis serveren
/// forsvinder (den ser sin foraelder blive pid 1).
let optagelse = null;

// De argumentnavne vaerktoejerne har. Alt andet er et navn modellen har fundet paa,
// og det logges som et fingeraftryk (Astra 25/9).
{
  const navne = new Set();
  const gaa = (sk) => {
    if (!sk || typeof sk !== 'object') return;
    for (const [k, v] of Object.entries(sk.properties || {})) { navne.add(k); gaa(v); }
    if (sk.items) gaa(sk.items);
  };
  for (const t of TOOLS) gaa(t.inputSchema);
  kendNoegler(navne);
}

// ⛔ FABLE 25/9 (runde 2): loggen lovede en linje naar serveren forsvinder - men den
//    linje skulle skrives af den server der var vaek. Nu skriver serveren selv, lige
//    foer den lukker, at den gaar, og beder hjaelperen afslutte filen. Resten (bytes,
//    sekunder) kan den ikke vente paa; det staar i linjen. En server der draebes med
//    SIGKILL kan intet skrive, og det siger docs.
process.on('exit', () => {
  // ⛔ R2 (Astra, MAALT 2/11 i skaerm-laan 15): en server der fik SIGTERM midt i et skridt, lod sin inputhjaelper
  //    skrive videre - ogsaa efter at skaermlaanet var givet til den naeste agent. Nu faar hver skrivende hjaelper
  //    besked (SIGTERM: slip knap/tast og gaa; paste: SIGUSR1, laeg udklipsholderen tilbage), foer serveren gaar.
  try { afbrydSkaermKald(); } catch { /* intet at goere i en exit-handler */ }
  const o = optagelse;
  if (!o || o.slut) return;
  try { o.barn.kill('SIGINT'); } catch { /* allerede vaek */ }
  try {
    record({ tool: 'computer_record', recording: 'stopping', file: o.sti, stopped_by: 'server-exit',
             note: 'the server is ending; the helper finishes the file on its own, and that last step is not in this log' });
  } catch { /* loggen kan ikke skrives - intet at goere i en exit-handler */ }
});
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => process.exit(0));

/// Den grund mennesket laeser, naar en handling spoerger hver gang. Én grund pr.
/// slags - «det ligner en sletning» er ikke grunden til at spoerge om en optagelse.
/// Hoejst 150 tegn: menulinje-ikonet viser 200, og «this one action only» skal med.
/// ⛔ B6 (29/9, panelet: «sikkerhedskontrol UDEN for agenten»). Porten vogter
///    denne servers egne kald - ikke et faengsel (godkend.js). En agent med en
///    shell under samme bruger kan klikke med osascript, og en browser-
///    automation kan sende fra webmail, helt uden om os. Den kontrol der LIGGER
///    uden for agenten, er klientens egne tilladelser. Vi kan ikke haandhaeve
///    dem - men vi kan sige praecis hvor hullerne staar, i stedet for at lade
///    porten ligne mere end den er. Kun laesning; kun de fundne regler naevnes.
const OMVEJE = [
  [/^Bash$|^Bash\((\*|:\*)\)$/, 'runs any shell command - including osascript, which can click and type in any app without this server'],
  [/^Bash\([^)]*osascript/i, 'runs AppleScript, which can click, type and send in any app without this server'],
  // ⛔ Runde 2 30/9 (Fable 1): hele browser-/computer-servere og deres skrivende
  //    vaerktoejer - ogsaa Claude in Chrome, computer-use og remote-devices, som
  //    klienterne selv skibes med. Vores egen server (computer-mcp) er ikke en omvej.
  [/^mcp__(?:(?!__)[\w-])*(browser|playwright|puppeteer|chrome|computer[-_]use|remote[-_]devices|desktop[-_]commander)(?:(?!__)[\w-])*__[\w-]*(click|fill|type|press|execute|evaluate|upload|navigate|select|drag|key|scroll|computer|form|input|javascript)/i,
   'drives a browser or the computer - webmail and web chats included - without this server'],
  [/^mcp__(?:(?!__)[\w-])*(browser|playwright|puppeteer|chrome|computer[-_]use|remote[-_]devices|desktop[-_]commander)(?:(?!__)[\w-])*(__\*)?$/i,
   'allows every tool of a browser or computer automation server - clicks and form fills included'],
  // Runde 1+2 (Fable P5, Fable 1): skaller og fortolkere, ogsaa med fuld sti, og
  // programmer der koerer andre programmer - root og browser-automation inklusive.
  [/^Bash\((\/[\w/.-]*\/)?(ba|z|k|c|da|fi|tc)?sh(\s|:|\)|$)/, 'runs a shell - and from there osascript, which can click and type in any app without this server'],
  [/^Bash\((\/[\w/.-]*\/)?(python\d*(\.\d+)?|node|ruby|perl|deno|bun|php|swift|open|shortcuts|automator|osacompile|cliclick)(\s|:|\)|$)/,
   'runs a script interpreter or an automation tool - enough to click, type and send without this server'],
  [/^Bash\((\/[\w/.-]*\/)?(sudo|doas)(\s*\*|:\*|\s+(\/\S*\/)?((ba|z|k|c|da|fi|tc)?sh|python\d*|node|ruby|perl|osascript|open)\b)/, 'runs commands as root - anything, including clicking and sending without this server'],
  [/^Bash\((\/[\w/.-]*\/)?(npx|bunx|pnpx|env|xargs|eval)(\s*\*|:\*|\s+(playwright|puppeteer|selenium)\b|\s+(\/\S*\/)?((ba|z|k|c|da|fi|tc)?sh|python\d*|node|ruby|perl|osascript)\b)/, 'runs any program it is given - browser automation included - without this server'],
];
function klientOmveje() {
  const hjem = homedir(), her = process.cwd();
  const filer = process.env.CMCP_KLIENT_INDSTILLINGER
    ? process.env.CMCP_KLIENT_INDSTILLINGER.split(':').filter(Boolean)
    : [join(hjem, '.claude', 'settings.json'), join(hjem, '.claude', 'settings.local.json'),
       join(her, '.claude', 'settings.json'), join(her, '.claude', 'settings.local.json')];
  const laest = [], fundet = [];
  for (const fil of filer) {
    let allow;
    try { allow = JSON.parse(readFileSync(fil, 'utf8'))?.permissions?.allow; } catch { continue; }
    laest.push(fil);
    for (const regel of Array.isArray(allow) ? allow : []) {
      // ⛔ Live-proeven 30/9: 128 «omveje» paa Gustavs maskine, de fleste praecise
      //    kommandoer (`Bash(node --check index.js)`) der kun tillader den ene ting.
      //    En Bash-regel er kun en omvej med et wildcard eller et script fra stdin.
      const r = String(regel);
      const arg = r.startsWith('Bash(') ? r.slice(5, -1) : null;
      if (arg !== null && r !== 'Bash' && !/\*/.test(arg) && !/(^|\s)-$/.test(arg.trim())) continue;
      const hvorfor = OMVEJE.find(([re]) => re.test(r))?.[1];
      if (hvorfor) fundet.push({ rule: String(regel).slice(0, 120), file: fil, why: hvorfor });
    }
  }
  return {
    bypasses: fundet,
    bypassesChecked: laest.length ? laest : 'no Claude Code settings found; other MCP clients are not checked',
    ...(fundet.length ? { bypassNote: `${fundet.length} rule(s) in your client let an agent act on this Mac without asking - this server's consent never sees those actions. Only the person can remove them.` } : {})
  };
}

/// ⛔ SKAERM-LAANET (29/9, panelet: B2 + B5). Mennesket laaner EN agent skaermen
///    i menulinje-ikonet, med Touch ID, i hoejst 15 minutter. Laanet ER den
///    aabne forbindelse til ikonet (godkend.js): lukkes den - tiden er gaaet,
///    mennesket tog skaermen tilbage, ikonet doede - er laanet slut, og
///    vaerktoejslisten meldes aendret. CMCP_BACKGROUND sat er et loft.
let laanHaandtag = null;
let laanNr = 0;
let laanAfgivet = false;
// R2 (Opus 🔴 + Astra): hvornaar mennesket sidst tog skaermen fra DENNE agent (0 = aldrig). Et stop skal naa agenten som et stop.
let tagetTilbageVed = 0;
// R3 (Opus): sagde ikonet IKKE hvorfor (et aeldre ikon, eller et der doede), ved vi ikke, om det var mennesket.
let tagetTilbageUsikkert = false;
const tagetTilbageTekst = () => tagetTilbageUsikkert ? 'the person took the screen back from this agent (or the menu bar icon closed)' : 'the person took the screen back from this agent';
const TILBAGE_PAUSE_MS = 120_000;
const TILBAGE_STOP = 'Stop, and tell them in the chat what you were doing - do not request the screen again by yourself.';
// Kun uden spoergsmaal: med spoergsmaalet afgoer mennesket hvert laan selv, og intet aendres dér.
// R3 (Astra): maalt paa et monotont ur - et vaegur der springer, forlaenger eller forkorter ikke pausen.
const nyligtTagetTilbage = () => skaermUdenSpoergsmaal() && tagetTilbageVed > 0 && performance.now() - tagetTilbageVed < TILBAGE_PAUSE_MS;
const POSTER_INPUT = new Set(['computer_click', 'computer_move', 'computer_drag', 'computer_scroll', 'computer_type', 'computer_key', 'computer_paste', 'computer_space']);     // agenten gav selv skaermen tilbage (en loglinje, ikke to)              // hvert laan sit nummer: et gammelt laans slut roerer ikke et nyt
let sidsteEgenHandling = 0;
const klientNavn = () => server.getClientVersion?.()?.name || process.env.CMCP_CLIENT || null;
async function meldListe() { try { await server.sendToolListChanged(); } catch { /* klienten lytter ikke */ } }

// R1 (Opus 🔴): et stop maa aldrig blive til «vent og spoerg igen» - Esc og ⌃⌥⌘. ER «stop alle». Efter «tag tilbage»
//    stopper agenten og spoerger i chatten. «Bliv ved» (Gustav 2/11) gaelder koeen: er skaermen optaget, venter anmodningen.
const SKAERM_UDEN_SPOERGSMAAL = 'Borrow the screen for a while - for the few steps that cannot be done from behind: moving the pointer, ' +
  'dragging, bringing a window forward, switching desktop, a file dialog. This server is set to borrow it without a question ' +
  '(CMCP_SCREEN_ASK=0): nobody is asked, and the loan is given at once - or, if another agent has the screen, a few seconds after ' +
  'that loan ends - for at most 15 minutes. If the wait runs out while another agent still has it, ask again. Each step still ' +
  'waits while the person is using the keyboard or mouse. If the person takes the screen back (Take the screen back now in the box, ' +
  'or Esc or Control-Option-Command-period, which also stop every agent), stop: tell them in the chat what you were doing, and ' +
  'never request the screen again by yourself. Password apps, deletions, and messages in the apps and web chats it recognises ' +
  'still ask. Say in `reason` what you need the screen for. action "release" hands it back as soon as you are done; "status" tells ' +
  'you whether you have it. Refused if the person has locked the server to background (CMCP_BACKGROUND set).';

async function skaermLaan(args) {
  const handling = args.action || 'request';
  const log = (decision, reason, asked = false) => record({ tool: 'computer_request_screen', tier: TIER.WRITE,
    args: scrubArgs(args), mode: currentMode(), target: 'screen', decision, asked, ...(asked ? { asker: 'menubar', presence: tagMaaling() } : {}), reason });
  if (currentMode() === 'readonly') {
    log('denied', 'read-only mode');
    return errorResult('Refused: read-only mode - the screen cannot be lent to an agent that may not touch anything.');
  }
  if (handling === 'status') {
    return textResult({ screen: laanAktivt() ? 'lent to this agent' : baggrund() ? 'background - the person has it' : 'foreground (CMCP_BACKGROUND=0)',
                        until: laanAktivt() ? new Date(laanTilTid()).toISOString() : null });
  }
  if (handling === 'release') {
    const havde = laanAktivt();
    laanAfgivet = true;
    const h = laanHaandtag; h?.();              // lukker forbindelsen -> slut() rydder op, logger og melder listen
    saetLaan(0); laanHaandtag = null;
    return textResult({ released: havde, note: havde ? 'The screen is the person\'s again.' : 'This agent did not have the screen.' });
  }
  if (baggrundLaast()) {
    log('denied', 'the person has locked this server to background mode');
    return errorResult('Refused: the person has locked this server to background mode (CMCP_BACKGROUND is set), so the screen cannot be lent to an agent. ' +
      'Use the quiet tools, or tell the person in the chat what you need.');
  }
  if (laanAktivt()) return textResult({ granted: true, already: true, until: new Date(laanTilTid()).toISOString() });
  if (!baggrund()) return textResult({ granted: true, already: true, note: 'This server runs with CMCP_BACKGROUND=0: it already has the foreground.' });
  const grund = String(args.reason || '').trim();
  if (!grund) return errorResult('Refused: say in `reason` what you need the screen for - the person decides on that.');
  // ⛔ R24 (Opus, MAALT): boksen viser hele spoergsmaalet - og Allow - kun op til 280 tegn
  //    (BOKS_MAX_TEGN i ikonet). En laengere grund gav kun Deny i boksen, mens vejledningen
  //    sendte mennesket netop dertil. Saa spoerges der ikke om den.
  //    Loftet gaelder HELE spoergsmaalet - serveren saetter «Use your screen for N minutes: »
  //    foran (maalt i 9c: en grund paa 280 gav et spoergsmaal paa 311).
  const laanMin = Math.max(1, Math.min(15, Number.isInteger(args.minutes) ? args.minutes : 10));
  const laanTekst = `Use your screen for ${laanMin} minutes: ${grund}`;
  const plads = 280 - ([...laanTekst].length - [...grund].length);
  if ([...laanTekst].length > 280) return errorResult(`Refused: \`reason\` is ${[...grund].length} characters - keep it to one sentence of at most ${plads}, so the person can read the whole question in the box in the corner of their screen and approve it there. Nobody was asked.`);
  // Runde 1 (Fable F5): et laan der ikke kan skrives i loggen, gives ikke.
  if (!loggenKanSkrives()) return errorResult(`Refused: the audit log at ${AUDIT_PATH} cannot be written, and the screen is not lent without a record.`);
  // ⛔ Runde 2 (Astra 1): nummeret blev talt op FOER spoergsmaalet - en anden
  //    anmodning (afvist som «already waiting») gjorde saa det godkendte laans
  //    slut ugyldigt, og laanet sluttede aldrig. Nu faar kun et ja et nummer.
  let nr = null, lukketFoerStart = false;
  const min = Math.max(1, Math.min(15, Number.isInteger(args.minutes) ? args.minutes : 10));
  // 2/11: CMCP_SCREEN_ASK=0 - ikonet giver laanet uden at spoerge (se skaermUdenSpoergsmaal i policy.js).
  // R2: har mennesket taget skaermen fra denne agent, er det et STOP: afvist i to minutter, og bagefter SPOERGES der
  //    (Touch ID) - mennesket greb ind, saa det er dem, der afgoer det naeste laan.
  if (nyligtTagetTilbage()) {
    log('denied', 'the person took the screen back from this agent less than two minutes ago');
    return errorResult(`Refused: ${tagetTilbageTekst()} less than two minutes ago. ${TILBAGE_STOP}`);
  }
  const spoerg = !skaermUdenSpoergsmaal() || tagetTilbageVed > 0;
  const svar = await laanSkaermen({ session: SESSION, client: klientNavn(), text: laanTekst, minutter: min, spoerg },
    skaermVentetid(), async (slutGrund) => {
      // Forbindelsen er lukket: tiden gik, mennesket tog skaermen, ikonet doede,
      // eller agenten gav den tilbage. Kun DETTE laans slut taeller.
      // R4 (Astra P1): tog mennesket skaermen, foer laanet var registreret (mens ja'ets maaling stadig koerte), er det stadig et
      //    stop - kun en GRUND fra ikonet taeller her (et kald serveren selv afbryder, lukker ogsaa uden grund).
      if (nr === null) {
        lukketFoerStart = true;
        if (slutGrund === 'taken-back' || slutGrund === 'stopped-all') { tagetTilbageVed = performance.now(); tagetTilbageUsikkert = false; }
        return;
      }
      if (nr !== laanNr) return;
      // R3 (Astra): ikonet siger HVORFOR (taken-back / stopped-all / expired). Kun uden grund (et aeldre ikon, eller et
      //    ikon der doede) gaettes der: sluttede laanet foer tid, og ikke fordi agenten gav det tilbage = taget tilbage.
      const plan = laanTilTid();
      const tagetTilbage = !laanAfgivet && (slutGrund ? (slutGrund === 'taken-back' || slutGrund === 'stopped-all')
                                                      : (plan > 0 && Date.now() < plan - 1500));
      if (tagetTilbage) { tagetTilbageVed = performance.now(); tagetTilbageUsikkert = !slutGrund; }
      saetLaan(0); laanHaandtag = null;
      // ⛔ Runde 1 (Astra 4): et traek eller en skrivning der er i gang, stoppes.
      const stoppet = afbrydSkaermKald();
      record({ tool: 'computer_request_screen', outcome: 'ended',
               reason: laanAfgivet ? 'the agent handed the screen back' : tagetTilbage ? 'the person took the screen back (or the menu bar icon closed) before the loan ran out' : 'the screen went back to the person', ...(stoppet ? { stopped: stoppet } : {}) });
      await meldListe();
    });
  // ⛔ R42 (Astra, MAALT): et afbrudt kald fik laanet, da mennesket sagde ja bagefter. Kom ja'et efter
  //    afbrydelsen, gives skaermen straks tilbage.
  if (svar.ok && kaldAfbrudt()) {
    svar.afslut?.();
    record({ tool: 'computer_request_screen', decision: 'cancelled', reason: afbrudtGrund('the screen was handed straight back') });
    if (kaldStoppet()) return errorResult('Stopped: the person pressed «Stop all agents now», so the screen was handed straight back. Ask them in the chat what they want before you continue.');
    return errorResult('Cancelled: the client cancelled this call, so the screen was handed straight back.');
  }
  // R1 (Astra P2): et aeldre ikon spoerger stadig og svarer «owner» - saa blev mennesket spurgt, uanset kontakten.
  // R3: null = ukendt (et aeldre ikon kan have spurgt) - IKKE det samme som «ikke oplyst» (undefined -> kontakten).
  log(svar.ok ? 'allowed' : 'denied', svar.grund, svar.spurgt !== undefined ? svar.spurgt : spoerg);
  // R45 (Opus F): et stop under ventetiden er ikke et nej - «use the quiet tools» ville bede agenten fortsaette.
  if (!svar.ok && kaldStoppet()) return errorResult(`Stopped: ${svar.grund}. Ask them in the chat what they want before you continue.`);
  if (!svar.ok) {
    // R1 (Opus): uden spoergsmaal er en udloebet ventetid ikke et nej fra mennesket - en anden agent havde skaermen.
    if (svar.koe) return errorResult(`Refused: ${svar.grund}. Nobody said no - ask again in a moment; the screen goes to one agent at a time.`);
    return errorResult(`Refused: ${svar.grund}. The screen stays with the person - use the quiet tools, and do not ask again with the same request.`);
  }
  if (lukketFoerStart) return errorResult('Refused: the screen was taken back the moment it was given. Ask again only if the person wants it.');
  // Runde 2 (Astra F5): kan laanet ikke skrives i loggen efter ja'et, gives det ikke.
  if (!loggenKanSkrives()) { svar.afslut?.(); return errorResult(`Refused: the audit log at ${AUDIT_PATH} cannot be written, and the screen is not lent without a record.`); }
  nr = ++laanNr; laanAfgivet = false;
  // R3 (Astra): mennesket bekraeftede selv dette laan (Touch ID) efter et «tag tilbage» - saa gaelder stoppet ikke laengere.
  if (svar.spurgt === true) tagetTilbageVed = 0;
  saetLaan(svar.til); laanHaandtag = svar.afslut;
  record({ tool: 'computer_request_screen', outcome: 'lent', until: new Date(svar.til).toISOString() });
  // Vores eget ur ogsaa: udloeber laanet, lukkes forbindelsen, og listen meldes.
  const t = setTimeout(() => { if (nr === laanNr && !laanAktivt()) laanHaandtag?.(); }, Math.max(0, svar.til - Date.now()) + 50);
  t.unref?.();
  await meldListe();
  return textResult({ granted: true, until: new Date(svar.til).toISOString(), minutes: min,
    note: 'The tools that take the screen are offered to you until then. Each step waits while the person is using the keyboard or mouse. ' +
          'Call computer_request_screen with action "release" as soon as you are done.' });
}

/// ⛔ Runde 4 (Astra 3 + Fable 1): hvordan blev teksten leveret? Baeres som et
///    ikke-talt felt paa svaret. Runde 3 ledte efter «"method":"accessibility"» i
///    svarets PROSA, hvor den aldrig stod - linjen kunne aldrig fyre.
function medInput(r, res) {
  Object.defineProperty(res, '__postedeInput', { value: r?.method !== 'accessibility', enumerable: false });
  return res;
}

/// Samme soegning for trykket og for sende-portens --dry: ellers kunne porten
/// doemme ét element og trykket ramme et andet.
function trykArgv(args) {
  const a = ['press', '--match-stdin', '--app', appArg(args)];
  if (args.role) a.push('--role', String(args.role));
  if (args.subrole) a.push('--subrole', String(args.subrole));
  if (Number.isInteger(args.index)) a.push('--index', String(args.index));
  if (args.first) a.push('--first');
  const soeg = {};
  if (args.title) soeg.title = String(args.title);
  if (args.contains) soeg.contains = String(args.contains);
  return { a, soeg };
}

/// ⛔ SENDE-PORTEN (29/9, dommen 28/9 D4 + trin 7). Er DETTE kald i en
///    beskedapp en afsendelse? Returnerer null (nej), { afvis } eller
///    { describe } - hvor teksten er skrevet af SERVEREN fra skaermen: hvem
///    samtalen er med, og hvad der staar i feltet. Modellens egne ord kommer
///    aldrig ind i den. Kan det ikke afgoeres, er svaret ja: hellere et
///    spoergsmaal for meget end en besked ingen godkendte.
/// Er menupunktets TASTATURGENVEJ en af dem der lukker eller sletter (Cmd+Q, Cmd+W …)?
/// ⛔ 1/10 (konsulent-panelet): ord baerer ikke paa tvaers af sprog - «Slut Skak» slap
///    igennem. Genvejen staar i programmets egen menu og er ens paa alle sprog.
///    Kan punktet ikke slaas op, spoerges der (lukket, ikke aabent).
async function menuGenvejErFarlig(app, path) {
  try {
    const dybde = Math.max(1, String(path).split('>').length);
    const r = await callHelper(['menus', '--app', String(app), '--depth', String(dybde)]);
    const p = (r?.items || []).find(x => x.path === path);
    if (!p) return true;
    return !!p.shortcut && tastSerFarlig(p.shortcut);
  } catch { return true; }
}

/// Hedder knappen et tryk eller klik rammer, noget der sletter, rydder eller lukker?
/// ⛔ 1/10 (konsulent-panelet, skaerm-koeen): README lover «Anything that deletes or
///    clears asks every time, recognised from the words in the action itself» - men
///    ordene blev kun laest paa menupunkter og genveje. En KNAP der hed «Slet» eller
///    «Erase», trykket med computer_press eller ramt af et klik, spurgte aldrig.
///    Samme ord som menuen. Kendes elementets navn ikke, kan det ikke doemmes herfra:
///    et tryk der ikke kan slaas op, finder heller ikke noget at trykke paa.
/// ⛔ 2/10 (Opus-panelet, canvas-spørgsmålet): den sætning gælder KUN press - et
///    tryk der ikke kan slås op, rammer intet, så at fejle åbent er harmløst der.
///    Et KOORDINAT-KLIK rammer skærmen uanset om opslaget her lykkes. Før stod
///    "intet fundet"/"intet navn"/en fejl alle som `false` (ikke farligt) - netop
///    de tre tilstande hvor serveren IKKE ved hvad der klikkes på (en canvas-tegnet
///    dialog, et fjernskrivebord, et navnløst element). README's løfte holdt ikke
///    på den vej: et "Delete" kunne rammes blindt uden at nogen blev spurgt. Et
///    punkt vi ikke kan identificere, er nu farligt - spørg, fail CLOSED.
/// ⛔ RETTET samme dag (CI, test/sende-port.mjs q9): den første udgave spurgte
///    ved ETHVERT navnløst element, inklusiv en navnløs AXGroup - et helt
///    almindeligt, harmløst layout-lag i Electron-apps. Sende-portens EGEN
///    `navnSender` har allerede løst præcis dette (runde 2, Fable 2 - se
///    kommentaren der): kun en rolle der plausibelt ER en knap (ukendt, eller
///    Button/Image/Unknown) kan overhovedet VÆRE et "Slet", så kun DEN
///    rolle-klasse spørger når navnet mangler. En gruppe kan ikke hedde "Delete".
/// ⛔ RETTET samme dag igen (CI, test/e2e-forloeb.mjs "click --app tager ikke
///    skaermen"): `at`-opslaget svarede `found:false` PAA EN HELT ALMINDELIG,
///    navngivet NSButton ("klik-maal") - maalt fejl -25200. Forsøgte da at lade
///    "punktet tilhører den app kaldet selv navngav" (targetBundleId === under)
///    tælle som harmløst.
/// ⛔ RETTET EN TREDJE GANG (review-security, 2/10, Critical, confidence 90):
///    den rettelse genåbnede PRÆCIS det Opus-panelet fandt. Et fjernskrivebord
///    eller en VM ejer sit eget vindue legitimt - "under" matcher ALTID "app"
///    derinde, for hele pointen med en RDP-klient er at AX-laget aldrig kan se
///    ind i den. At kende APPEN er ikke det samme som at kende ELEMENTET.
///    Prøvede derefter et genforsøg 150ms senere (en ægte AX-kvirk burde være
///    forbigående, et opaque fjernskrivebord ville fejle igen) - MÅLT at
///    svigte: samme -25200 to gange i træk på den samme knap. Kvirken er ikke
///    timing. Der er ingen billig måde at skelne "en helt almindelig knap AX
///    tilfældigvis ikke kan slå op" fra "et fjernskrivebord der aldrig kan
///    slås op" med kun ÉT punkt-opslag - så der gættes ikke mere. `found:false`
///    spørger nu ALTID, uden undtagelse. computer_click bliver dyrere på en
///    kendt AX-kvirk (test/e2e-forloeb.mjs's egen "klik-maal"-knap rammes af
///    den) - det er prisen for at lukke hullet, og den er betalt med vilje.
function kanVaereKnap(rolle) {
  return !rolle || /^AX(Button|Image|Unknown)$/.test(String(rolle));
}
/// ⛔ 7/10 (panel R8, punkt I): et tryk hvis maal toerkoerslen ikke kan vise, spurgte
///    mennesket (F5, fail-closed) - om et ja til noget der alligevel ikke kunne ske:
///    toerkoersel og tryk bruger SAMME soegning og samme valg (main.swift `--dry`), saa
///    `not-found` og `ambiguous` fejler ogsaa det rigtige tryk. Koden kalder det selv
///    «et spildt og forvirrende samtykke» (se `computer_record` nedenfor). Nu afvises
///    det uden at spoerge, med den samme tekst og de samme kandidater som det rigtige
///    tryk ville have givet - vaerktoejets loefte til modellen er uaendret.
///    Et tidsudloeb afvises ogsaa (bevidst stramning, Astra R8): intet vides om hvad
///    der ville blive trykket, og et spoergsmaal kan ikke goere det vidst.
async function trykForhaand(args) {
  try {
    const { a, soeg } = trykArgv(args);
    const d = await callHelper([...a, '--dry'], { stdin: JSON.stringify(soeg), timeout: 15000 });
    const el = d?.would_press;
    if (!el) return { afvis: 'Refused: what would be pressed could not be determined. Nothing was pressed, and nobody was asked.', grund: 'press: target unknown' };
    return { farlig: [el.name, ...(el.names || []), el.title].filter(Boolean).some(n => menuSerFarlig(n)), rolle: el.role };
  } catch (err) {
    if (err instanceof HelperError && (err.code === 'not-found' || err.code === 'ambiguous')) {
      const ekstra = err.extra ? '\n\n' + ekstraTekst(err.extra) : '';
      return { afvis: `Error (${err.code}): ${err.message}${ekstra}\n\nNothing was pressed, and nobody was asked.`, grund: `press: ${err.code}` };
    }
    if (err instanceof HelperError && err.code === 'helper-timeout') {
      return { afvis: 'Refused: finding the element took too long, so what would be pressed could not be confirmed. Nothing was pressed, and nobody was asked. Try again.', grund: 'press: lookup timed out' };
    }
    return { afvis: `Refused: what would be pressed could not be determined (${err?.message || 'unknown error'}). Nothing was pressed, and nobody was asked.`, grund: 'press: lookup failed' };
  }
}
/// Klikkets halvdel af porten. Trykkets ligger i `trykForhaand` (7/10): et klik kan
/// ramme noget tilgaengelighedslaget ikke ser (canvas, fjernskrivebord), saa «intet
/// fundet» spoerger her fortsat - et tryk uden fundet element kan slet ikke ske.
// ⛔ R11 (Astra, MAALT): et traek sender mouseDown paa startpunktet, og hjaelperens stopvej sender mouseUp samme sted
//    (Input.swift) - et traek KAN altsaa vaere et klik paa startpunktet, uanset laengde og «samme element». Gaet om det
//    blev omgaaet (genmaalingen, tom ramme). Nu doemmes et traeks STARTPUNKT praecis som et klik: sende-dom, farlige
//    knapper og adgangskode-sider; skydere og tekstmarkering blokeres ikke af en heuristik.
const KLIK_LIG = (name) => name === 'computer_click' || name === 'computer_drag';
const klikPunkt = (name, args) => name === 'computer_drag' ? [args.fromX, args.fromY] : [args.x, args.y];

// Opus R19 B4 (MAALT): et navn af mellemrum, linjeskift eller usynlige tegn (U+200E, aria-label=" ") talte som et NAVN i
//    fare-porten, saa «vi ved ikke hvad det er» blev slaaet fra af ét mellemrum. Et navn er kun et navn med bogstaver eller cifre;
//    fareordene er ord, saa intet navn uden bogstaver kunne alligevel goere noget farligt - reglen goer kun dommen strengere.
// R21 (Opus, MAALT): Hangul-fyld (U+3164, U+115F, U+FFA0) er «bogstaver» (\p{Lo}), men usynlige - de taeller ikke som navn.
const harNavn = (x) => /(?!\p{Default_Ignorable_Code_Point})[\p{L}\p{N}]/u.test(String(x ?? ''));
// Opus R20 (MAALT): i SEND-porten skal modtager og tekst kunne SES - en modtager eller en besked der kun er U+200E talte som
//    «laest fra skaermen», og mennesket sagde ja til noget blankt. Synlig = ikke kun mellemrum, styre- eller formattegn;
//    «👍» er en synlig besked uden bogstaver og spoerges om som foer.
// R21 (Opus, MAALT over alle 1.114.112 kodepunkter): ogsaa Hangul-fyld, braille-blank (U+2800), variantvaelgere og loese
//    accenter er blanke. Reglen er aldrig mildere end den forrige og siger stadig ja til «👍», «❤️», «🇩🇰» og «é».
const synlig = (x) => /[^\p{Z}\p{C}\p{M}\p{Default_Ignorable_Code_Point}\u2800]/u.test(String(x ?? ''));
// Et vindues titel uden de usynlige tegn - saa «WhatsApp»+U+200E stadig er WhatsApp, og en blank titel er blank (R21).
// R22 (Opus, MAALT): at SLETTE maerkerne fjernede ordgraensen - «WhatsApp»+U+FEFF+«Web» blev «WhatsAppWeb», og et tryk paa Send gik
//    igennem uden spoergsmaal (spurgt 1 foer, 0 efter). Et mellemrum bevarer graensen: 0 mildere af 54.491.136 maalte titler.
const renTitel = (x) => String(x || '').replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, ' ').trim();
// Hvordan et element under et klik naevnes for mennesket: titel, ellers beskrivelse, ellers rollen.
function knapNavn(e) {
  const k = forfader(e);
  // Opus R17 O3 (MAALT): sidens tekst gik raa ind i dialogen («Delete\n\nThis is a harmless …»). Nu én linje.
  const n = String([e?.title, e?.description, k?.title, k?.description].find(harNavn) || '').replace(/\s+/g, ' ').trim();
  return n ? `«${n.slice(0, 80)}»` : `an unnamed ${String(k?.role || e?.role || 'element').replace(/^AX/, '').toLowerCase()}`;
}
// Foer npm (B7, Opus R11-O4): hjaelperen giver den trykbare forfader til en tekst/et billede i en knap (`control`). En aeldre
// hjaelper giver den ikke - saa er alt som foer.
function forfader(e) {
  const c = e?.control;
  return c && typeof c === 'object' && typeof c.role === 'string' ? c : null;
}

async function knapErFarlig(name, args, appKlik = null, forhaand = null) {
  const [kx, ky] = klikPunkt(name, args);
  if (KLIK_LIG(name) && Number.isFinite(kx) && Number.isFinite(ky)) {
    try {
      // R27: med `app` er det maalprogrammets eget element (doemt i porten), ikke det oeverste vindue.
      const d = appKlik || forhaand || await callHelper(['at', '--x', String(kx), '--y', String(ky)], { timeout: 8000 });
      if (!d?.found) return true;
      // R4 5/11 (Astra): et punkt i en adgangskode-side inde i en browser er lige saa farligt som et adgangskode-program.
      if (d.password_page) return true;
      // Opus R17 O1 (MAALT): forfaderen ERSTATTEDE elementets uvished - et navnloest ikon i en knap «Open» blev ufarligt og klikket
      //    uden spoergsmaal. Nu er dommen MONOTON: elementets egen dom gaelder, og forfaderen kan kun laegge fare oveni.
      const egen = (navne, rolle) => { const n = navne.filter(harNavn); return n.length ? n.some(x => menuSerFarlig(x)) : kanVaereKnap(rolle); };
      const c = forfader(d);
      return egen([d.title, d.description], d.role) || (c ? egen([c.title, c.description], c.role) : false);
    } catch { return true; }
  }
  return false;
}

async function sendeDom(name, args, bid, appKlik = null, forhaand = null) {
  let slags = beskedSlags(bid);
  if (!slags) return null;
  let s = null;
  const laes = async () => s ??= await callHelper(['samtale', '--app', appVaerdi(args, bid)], { timeout: 15000 }).catch(() => ({}));
  // Den kontrol et tryk eller klik rammer - slaaet op ÉN gang. `fejl` = opslaget
  // mislykkedes; saa kan intet bindes, og en afsendelse afvises (runde 4, Astra 2).
  let kontrolSvar;
  const kontrol = async () => {
    if (kontrolSvar !== undefined) return kontrolSvar;
    try {
      if (name === 'computer_press') {
        const { a, soeg } = trykArgv(args);
        const d = await callHelper([...a, '--dry'], { stdin: JSON.stringify(soeg), timeout: 15000 });
        const el = d.would_press;
        kontrolSvar = el ? { navne: [el.name, ...(el.names || []), el.title], rolle: el.role, vindue: el.window || null, ramme: el.frame || null, fundet: true }
                         : { fejl: true };
      } else if (KLIK_LIG(name)) {
        const [kx, ky] = klikPunkt(name, args);
        const d = appKlik || forhaand || await callHelper(['at', '--x', String(kx), '--y', String(ky)], { timeout: 8000 });
        const c = forfader(d);
        // Opus R17 O1: elementets egne navne og rolle doemmes for sig; forfaderen (B7) doemmes oveni, aldrig i stedet.
        kontrolSvar = { navne: [d.title, d.description], rolle: d.role, forfader: c ? { navne: [c.title, c.description], rolle: c.role } : null,
                        vindue: d.window || null, ramme: d.frame || null, fundet: !!d.found, andetProgram: d.bundleId !== bid };
      } else kontrolSvar = null;
    } catch { kontrolSvar = { fejl: true }; }
    return kontrolSvar;
  };
  // En browser er kun en beskedapp naar vinduet ER en webchat eller webmail. Runde 4
  // (Astra 2): et tryk kan ramme en knap i et ANDET vindue end det fokuserede, saa
  // baade det fokuserede vindues titel og kontrollens vindues titel doemmes.
  if (slags === 'browser') {
    const t = await callHelper(['samtale', '--app', appVaerdi(args, bid), '--title-only'], { timeout: 8000 }).catch(() => ({}));
    const k = await kontrol();
    // R7-R10: et klik i en adgangskode-side naar ikke hertil - det afvises foer sende-dommen (med og uden app).
    // Runde 5 (Astra 2, Fable 1): en kontrol hvis vindue ikke kan laeses, er et ukendt
    // vindue - det doemmes som den fokuserede titel doemmes: fejl-lukket, som en chat.
    const titler = [renTitel(t.window), ...(k ? [k.fejl ? '' : renTitel(k.vindue)] : [])];
    // Kan en titel ikke laeses (eller er den blank/usynlig, R21), ved vi ikke hvad siden er: behandl den som en chat (fejl lukket).
    slags = titler.some(x => !synlig(x) || WEBCHAT.test(x)) ? 'chat' : titler.some(x => WEBMAIL.test(x)) ? 'mail' : null;
    if (!slags) return null;
  }
  // I en chat er et linjeskift - og ethvert andet styretegn end tab - en usynlig afsendelse.
  if (name === 'computer_type' && slags === 'chat' && /[\p{Cc}\p{Zl}\p{Zp}]/u.test(String(args.text ?? '').replace(/\t/g, ''))) {
    return { afvis: 'in a chat app a line break sends the message. Type the text without it, then send with ' +
      'computer_key return - that asks the person first and shows them who it goes to and what it says.' };
  }
  // Et element UDEN navn er kun en mulig send-knap hvis det ER en knap (eller vi
  // ikke ved hvad det er) - ikke et navnloest menupunkt i menulinjen (claim 35, 30/9).
  // Ved et KLIK er et navnloest element kun en mulig send-knap hvis det er en knap eller
  // et billede - i Electron-apps rammer et klik ofte en navnloes gruppe (Fable R2 2).
  const navnSender = (navne, rolle = '', klik = false) => {
    const n = navne.filter(harNavn).join(' ').trim();   // R19 B4
    if (n) return SENDE_ORD.test(n);
    // Runde 3 (Astra 3): en UKENDT rolle er ogsaa ved et klik en mulig send - kun
    // en KENDT ufarlig rolle (fx AXGroup) er undtaget.
    // ⛔ 2/10: klik-grenen her var en ORD-FOR-ORD kopi af knapErFarlig's
    // kanVaereKnap() (samme mønster genbrugt bevidst). To kopier af samme
    // logik betyder at en mutation i den ene maskeres af den anden - MÅLT:
    // mutant R3-ukendt-rolle-ufarlig overlevede, fordi knapErFarlig stadig
    // spurgte af sin EGEN grund. Kalder nu den delte funktion direkte -
    // én kilde, én mutation rammer begge gates' prøver.
    return klik ? kanVaereKnap(rolle) : (!rolle || /^AX(Button|Image|Group|Unknown|Link)$/.test(String(rolle)));
  };
  let knapVindue = null, knapRamme = null, erKontrol = false, navnloes = false;
  let sender = false;
  if (name === 'computer_key') {
    sender = tastSender(args.combo, slags);
    // Mellemrum trykker paa en knap der har fokus (runde 1, Astra 1).
    if (!sender && /(^|\+)space$/i.test(String(args.combo || ''))) {
      const rolle = String((await laes()).field?.role || '');
      sender = !/^AX(TextArea|TextField|ComboBox|SearchField)$/.test(rolle);
    }
  }
  if (name === 'computer_menu') sender = SENDE_ORD.test(String(args.path || '').split('>').pop() || '');
  if (name === 'computer_press' || KLIK_LIG(name)) {
    // erKontrol FOER opslaget: et opslag der fejler, maa ikke springe bindingen over.
    erKontrol = true;
    const k = await kontrol();
    if (!k || k.fejl) sender = true;
    else {
      // Intet element, et andet program foran, eller et element UDEN navn: vi ved ikke hvad det er - saa er det en mulig send.
      sender = (KLIK_LIG(name) && (!k.fundet || k.andetProgram)) || navnSender(k.navne, k.rolle, KLIK_LIG(name))
            || (k.forfader ? navnSender(k.forfader.navne, k.forfader.rolle, KLIK_LIG(name)) : false);
      knapVindue = k.vindue; knapRamme = k.ramme;
      // Foer npm (Opus R12 X5): et NAVNLOEST element (fx et billede man traekker ud af en chat) kaldtes «the Send control».
      navnloes = !k.fundet || k.andetProgram || ![...k.navne, ...(k.forfader?.navne || [])].some(harNavn);
    }
  }
  if (!sender) return null;
  const sam = await laes();
  // 1/10: en modtager laest fra samtalens top (og set i chatlisten) vinder over overskrifter.
  const hvem = [...(sam.recipient ? [sam.recipient] : (sam.headings || []))].map(x => String(x || '').trim()).filter(synlig);
  const felt = sam.field || {};
  // ⛔ Runde 2 (Astra 3): et soegefelt er ikke en besked, og uden kolonnen (feltets
  //    ramme) er navnene ikke bundet til feltet. Og Send-knappen skal ligge i det
  //    vindue hvis samtale mennesket faar vist.
  const erBeskedfelt = /^AX(TextArea|TextField)$/.test(String(felt.role || '')) && felt.subrole !== 'AXSearchField';
  const tekst = felt.secure || !erBeskedfelt ? null : (typeof felt.value === 'string' && synlig(felt.value) ? felt.value : null);
  // ⛔ Runde 3 (Astra 2): vinduet SKAL kunne laeses, og Send-kontrollen skal ligge
  //    paa beskedfeltets raekke - saadan ligger den i chat-apps. Ellers kan knappen
  //    hoere til et andet felt end det hvis tekst mennesket godkendte.
  if (erKontrol) {
    const f = felt.frame, k = knapRamme;
    // Runde 4 (Astra 2): VED SIDEN AF feltet - samme raekke OG vandret lige ved det
    // (inde i feltet eller hoejst 160 pt til hoejre). Kun lodret lod en knap langt
    // til hoejre, i et andet felt eller vindue paa samme hoejde, passere.
    const sammeRaekke = f && k && k.y < f.y + f.h + 16 && k.y + k.h > f.y - 16
                        && k.x >= f.x - 16 && k.x <= f.x + f.w + 160;
    if (!knapVindue || !sam.window || !sammeRaekke) {
      return { afvis: `${navnloes ? 'what is under that point has no name that rules out a Send control, so it is treated as one - and it' : 'the Send control'} could not be tied to the text field whose message would be sent (its window or position could not be read, or it is not next to that field). Nothing was sent. Ask the person to do this step themselves.` };
    }
  }
  if (knapVindue && sam.window && knapVindue !== sam.window) {
    return { afvis: `the Send control is in the window "${String(knapVindue).slice(0, 60)}", not in the conversation shown ("${String(sam.window).slice(0, 60)}"), so a yes could not be tied to it. Nothing was sent.` };
  }
  if (hvem.length && sam.column !== true) {
    return { afvis: 'the name of the conversation could not be tied to the text field (the field\'s position could not be read), so a yes could not be tied to who it goes to. Nothing was sent. Ask the person to send it themselves.' };
  }
  // ⛔ Runde 1 (Astra 3, Fable P4): kan modtager ELLER tekst ikke laeses, kan et ja
  //    ikke bindes til det der sendes - og en genkontrol af to «ulaeselige» er
  //    ingen kontrol. Saa sendes intet herfra; mennesket kan selv sende.
  if (!hvem.length || !tekst) {
    return { afvis: `${!hvem.length ? 'who this message goes to' : 'the text of this message'} could not be read from the screen, ` +
      'so a yes could not be tied to what would actually be sent. Nothing was sent. Ask the person to send it themselves, ' +
      'or open the conversation so its name is shown above the text field.' };
  }
  const fp = JSON.stringify({ w: sam.window || '', h: sam.headings || [], r: sam.recipient || '', v: felt.value, c: !!sam.column });
  return { fp, describe: [
    `Send a ${slags === 'mail' ? 'mail' : 'message'} in ${bid}.`,
    `To (read from the screen, above the text field): ${hvem[0]}`,
    `Message (read back from the field): “${tekst}”`
  ].join(' ') };
}

export function hvorforSpoerg(name, args, { usloeretBillede, optagStart }) {
  if (optagStart) return 'Password manager apps are left out, but one opened mid-recording can show for a moment. Password manager pages inside a browser are NOT left out, and password fields elsewhere are NOT blacked out.';
  if (usloeretBillede) return 'Password fields will NOT be blacked out in this image, and the image goes to the agent.';
  if (name === 'computer_space') return 'This changes which desktop you are looking at.';
  if (name === 'computer_quit' || (name === 'computer_window' && args.button === 'close')) return 'Unsaved work in it can be lost.';
  if (name === 'computer_key') return 'This key combination can close, quit, delete or interrupt something, depending on the app it lands in.';
  // ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F7): her stod «deletes or clears» - ogsaa om «Edit > Replace» og «Discard
  //    Changes», som 0.4.2 lod spoerge. Et samtykke til en forkert grund er ikke et samtykke. Teksten skal sammen med
  //    « If you allow it, this one action only.» kunne staa i ikonets 200 tegn (godkend.js `kort`; knap-ord 23 maaler det).
  if (name === 'computer_menu') return 'This may delete, clear, discard, replace, close, quit or sign out something - a guess from its name or shortcut. The path above is the part that is certain.';
  return null;
}

async function optag(args) {
  const nu = () => Math.round((Date.now() - optagelse.start) / 1000);
  if (args.action === 'status') {
    return textResult(optagelse && !optagelse.slut
      ? { recording: true, path: optagelse.sti, seconds: nu(), maxSeconds: optagelse.max }
      : { recording: false });
  }
  if (args.action === 'stop') {
    if (!optagelse) throw new HelperError('nothing is being recorded', 'not-recording');
    const o = optagelse;
    // ⛔ FABLE 25/9 (runde 2): et stop MENS optagelsen startede, ramte hjaelperen foer
    //    den kunne haandtere signalet - filen blev aldrig afsluttet. Vent paa starten.
    await Promise.race([o.startLinje, new Promise(res => setTimeout(res, 40_000))]);
    if (!o.slut) { try { o.barn.kill('SIGINT'); } catch { /* allerede vaek */ } }
    const TIDEN = Symbol('tiden');
    const r = await Promise.race([o.faerdig, new Promise(res => setTimeout(() => res(TIDEN), 40_000))]);
    // ⛔ Astra 25/9: `optagelse = null` uden at se efter - en NY optagelse startet
    //    mens dette stop ventede, mistede sin reference og kunne ikke stoppes.
    if (optagelse === o) optagelse = null;
    if (r === TIDEN) { try { o.barn.kill('SIGKILL'); } catch {} if (optagelse === o) optagelse = null; throw new HelperError('the recording did not finish within 40 seconds', 'record-timeout'); }
    // ⛔ FABLE 25/9: en hjaelper der doede uden et ord, blev meldt som «did not finish
    //    within 40 seconds» - efter 0 sekunder. Det er to forskellige ting.
    if (!r) throw new HelperError(`the recording ended without a result; check ${o.sti}`, 'record-failed');
    if (!r.ok) throw new HelperError(`${r.error || 'the recording failed'}${r.path && r.bytes ? ` - the file up to that point: ${r.path}` : ''}`, r.code || 'record-failed');
    const res = textResult({ ...r, note: 'The file is for a person to watch. This server never reads it back.' });
    // Stop er et LAESE-kald, saa den faelles advarsel om en uskrevet udfaldslinje naar
    // det ikke (Astra 25/9). Slutningen blev skrevet lige foer - kunne den ikke, siges det.
    if (!loggenKanSkrives()) res.content.push({ type: 'text', text: `Note: the end of this recording could not be written to the audit log at ${AUDIT_PATH}.` });
    return res;
  }
  if (optagelse && !optagelse.slut) {
    throw new HelperError(`a recording is already running (${optagelse.sti}); stop it first`, 'already-recording');
  }
  const max = Math.min(3600, Math.max(1, Math.round(args.maxSeconds ?? 600)));
  const mappe = process.env.CMCP_RECORD_DIR || join(homedir(), 'Movies', 'Computer MCP');
  mkdirSync(mappe, { recursive: true });
  // To servere kan optage samtidig (én ad gangen gaelder pr. server), saa samme
  // sekund maa ikke give samme fil.
  const stempel = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  let sti = join(mappe, `computer-mcp-${stempel}.mov`);
  for (let i = 2; existsSync(sti); i++) sti = join(mappe, `computer-mcp-${stempel}-${i}.mov`);
  const hj = helperPath();
  if (!hj) throw new HelperError('the helper binary was not found', 'helper-missing');
  const a = ['record', '--out', sti, '--seconds', String(max)];
  if (Number.isInteger(args.displayId)) a.push('--display-id', String(args.displayId));
  // R6 (Opus, MAALT 4/4): en optagestart, der kom ind lige FOER nedlukningen, kunne naa hertil efter den - optageren startes ikke.
  if (nedlukningIGang()) throw new HelperError('the server is shutting down, so nothing new was started', 'shutting-down');
  const barn = spawn(hj, a, { stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '', sidste = null, startet, erStartet = false;
  const startLinje = new Promise(res => { startet = res; });
  const faerdig = new Promise(res => {
    barn.stdout.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 1);
        let j = null; try { j = JSON.parse(l); } catch { continue; }
        if (j.recording === true) { erStartet = true; startet(j); } else sidste = j;
      }
    });
    // ⛔ FABLE 25/9, MAALT: en optagelse der stoppede af sig selv (loft, serveren
    //    vaek, fejl midtvejs) efterlod NUL linjer i loggen, og stop-linjen bar
    //    hverken fil, varighed eller aarsag. Loggen kunne ikke svare paa «hvilken
    //    fil, hvor laenge, hvorfor stoppede den». Slutningen skrives nu HER, det
    //    ene sted alle veje ud af en optagelse passerer - ogsaa stop-kaldet.
    // ⛔ ASTRA 25/9: 'exit' kan komme FOER stdout er toemt - saa manglede slutlinjen
    //    (og med den, loglinjen). 'close' kommer efter.
    barn.on('error', (e) => { sidste = sidste || { ok: false, code: 'spawn-failed', error: String(e.message).slice(0, 200) }; });
    barn.on('close', () => {
      if (optagelse && optagelse.barn === barn) optagelse.slut = true;
      startet(null);
      if (erStartet) {
        const ok = sidste?.ok === true;
        record({ tool: 'computer_record', recording: 'stopped', file: sti,
                 outcome: ok && !sidste.error ? 'ok' : 'error',
                 stopped_by: ok ? (sidste.stopped_by || 'unknown') : (sidste?.stopped_by || 'error'),
                 ...(ok ? { seconds: sidste.seconds, bytes: sidste.bytes, excluded_apps: sidste.excluded_apps || [] }
                        : { error: sidste?.code || 'no-result',
                            ...(sidste?.error ? { message: String(sidste.error).slice(0, 300) } : {}),
                            ...(Number.isInteger(sidste?.bytes) ? { bytes: sidste.bytes } : {}),
                            ...(Array.isArray(sidste?.excluded_apps) ? { excluded_apps: sidste.excluded_apps } : {}) }) });
      }
      res(sidste);
    });
  });
  optagelse = { barn, sti, max, start: Date.now(), faerdig, startLinje, slut: false };
  const f = await Promise.race([startLinje, new Promise(res => setTimeout(() => res(null), 40_000))]);
  if (!f) {
    try { barn.kill('SIGINT'); } catch {}
    const r = await Promise.race([faerdig, new Promise(res => setTimeout(() => res(null), 5_000))]);
    // ⛔ Astra 25/9: et barn der ignorerede signalet, blev efterladt uden at nogen
    //    kunne stoppe det. Nu draebes det.
    if (!r) { try { barn.kill('SIGKILL'); } catch {} }
    if (optagelse && optagelse.barn === barn) optagelse = null;
    throw new HelperError(r?.error || 'the recording did not start', r?.code || 'record-failed');
  }
  // R46 (Astra, MAALT): stoppet under opstarten - processen har faaet SIGINT; svaret maa ikke sige «Recording».
  if (kaldStoppet()) return errorResult('Stopped: the person pressed «Stop all agents now» while the recording started, so it was stopped again. Ask them in the chat what they want before you continue.');
  record({ tool: 'computer_record', recording: 'started', file: sti, max_seconds: max,
           ...(Number.isInteger(f.displayId) ? { displayId: f.displayId } : {}), excluded_apps: f.excluded_apps || [] });
  return textResult({ recording: true, path: sti, maxSeconds: max, excluded_apps: f.excluded_apps || [],
    note: 'Recording. Call computer_record with action "stop" to finish the file.' });
}

/// ⛔ R17 (Astra + Opus, enige 9/10): navnet fortolkes ÉN gang - af porten. Har porten
///    fundet et KOERENDE program, faar alt efter porten (forhaandstjek, genmaaling og
///    levering) det valgte id som `=<id>`: hjaelperen og findProgram slaar saa KUN det
///    praecise id op og afviser, hvis programmet er vaek - ingen navne, ingen store/smaa.
///    Tekst, samtykke og log beholder agentens navn (args.app er uroert).
///    Opstart af et lukket program beholder navnet: et id ville lade Launch Services
///    vaelge enhver kopi der paastaar id'et (programURL, 24/9).
const BUNDET = Symbol('bundet maal');
/// R27: det vindue porten doemte et klik med `app` i - leveringen bindes til det (`--window`).
const KLIK_VINDUE = Symbol('click window');
// Roller hvis klik aabner en menu (10/10): en menu fra et program bagved tegnes paa menneskets skaerm.
const MENU_ROLLER = new Set(['AXPopUpButton', 'AXMenuButton', 'AXComboBox', 'AXMenuBarItem']);
// R28 R5: menuvagten gaelder i baggrunden uden laan - hjaelperen afviser menuroller og lukker en ny menu.
// Under laan (eller i forgrunden) maa en menu aabnes, og saa maa nettet ikke lukke den.
/// S1b: hvor laenge et skridt selv venter paa mennesket (pause eller at forlade programmet). Hele kaldet har
/// desuden ét budget (godkend.js restMs, 50 s), som alle ventetider tager af - under klienternes 60 s. Proeverne saetter det kort.
const ventSek = () => { const v = Number(process.env.CMCP_WAIT_SEK); return Number.isFinite(v) && v >= 0 ? Math.min(v, 40) : 40; };
const menuVagt = () => baggrund() && !laanAktivt();
const menuFlag = (args) => (args.app && menuVagt() ? ['--menu-vagt'] : []);
// R29 (Astra): kunne nettet ikke se, om en menu aabnede, siges det ogsaa - «ukendt» er aldrig «nej».
const menuNote = (r) => (r?.menu_opened ? ` A menu opened on the person's screen: ${r.why}`
  : r?.menu_check === 'unknown' ? ` Note: ${r.why}.` : '');
const appArg = (args) => (args[BUNDET] ? `=${args[BUNDET]}` : String(args.app));
/// Et id serveren selv har i haanden (fx porten maal), i den bundne form naar kaldet er bundet
/// til netop det id (R18, Astra: sendeportens og vinduernes opslag fik det ubundne id).
const appVaerdi = (args, bid) => (args[BUNDET] && args[BUNDET] === bid ? `=${bid}` : bid);

async function runTool(name, args) {
  switch (name) {
    case 'computer_permissions': {
      const r = await callHelper(['permissions']);
      const omveje = klientOmveje();
      return textResult({
        ...omveje,
        accessibility: r.accessibility,
        screenRecording: r.screenRecording,
        macos: r.macos,
        mode: currentMode(),
        ...(tilstandAdvarsel() ? { modeWarning: tilstandAdvarsel() } : {}),
        auditLog: AUDIT_PATH,
        background: baggrund(),
        hint: (r.accessibility && r.screenRecording)
          ? 'Both permissions are granted.'
          : 'Missing access: System Settings > Privacy & Security > Accessibility and Screen & System Audio Recording. Grant it to the app that runs the MCP server - the permission belongs to that app, not to this tool.'
      });
    }
    case 'computer_apps': return textResult(await callHelper(['apps']));
    case 'computer_windows': {
      const a = ['windows']; if (args.app) a.push('--app', appArg(args));
      return textResult(await callHelper(a));
    }
    case 'computer_inspect': {
      // ⛔ OMBYGGET 22/9, fundet af to raadgivere og maalt paa Gustavs IDE:
      //
      //    Standard-dybden 12 stoppede OVER indholdet. I en Electron-app ligger
      //    teksten paa dybde 22-26. Maalt: dybde 12 saa 9 stykker tekst; dybde
      //    40 med loft 1500 saa 770. Agenten saa ni ting, konkluderede «tomt»
      //    og tog et skaermbillede - den dyreste vej der findes.
      //
      //    Og formen var forkert. Samme indhold som indrykket JSON: 1.485.390
      //    tegn. Som ren tekst: 102.450. Fjorten gange. browser-mcp's
      //    `get_page_content` giver siden som tekst; det er det der kopieres.
      //
      //    `format: 'json'` findes stadig for den der vil have rammer og dybde.
      const a = ['inspect'];
      if (args.app) a.push('--app', appArg(args));
      a.push('--depth', String(args.depth ?? 40), '--limit', String(args.limit ?? 1500));
      const r = await callHelper(a);
      const noder = r?.nodes || [];
      if ((args.format ?? 'text') === 'json') {
        // Slankere: app og bundleId staar én gang, ikke paa hver node, og en
        // node uden tekst og uden noget at trykke paa, faar ingen ramme.
        const app0 = noder[0]?.app, bid0 = noder[0]?.bundleId;
        const slanke = noder.map(({ app, bundleId, frame, ...rest }) => {
          const harTekst = rest.title || rest.value || rest.desc;
          return (harTekst || rest.pressable) && frame ? { ...rest, frame } : rest;
        });
        return textResult({ app: app0, bundleId: bid0, count: slanke.length, nodes: slanke });
      }
      return textResult(somTekst(noder, r));
    }
    case 'computer_pending': {
      const liste = ventende(args.limit ?? 20);
      if (!liste.length) return textResult('Nothing is waiting for a human.');
      return textResult({
        path: KOE_PATH, waiting: liste.length, entries: liste,
        note: 'These were already refused - this is a list, not a button, and nothing here can be approved from here. While the Computer MCP menu bar icon is running, a new attempt waits there for the person to allow it with Touch ID instead of being refused at once. Password apps and unknown targets can never be approved that way.'
      });
    }
    case 'computer_learning': {
      // ⛔ 28/9 (Gustav): «lav en learningsfil som alles computermcp kan opdatere,
      //    saa vi ser den og kan forbedre computermcp». I dag gav agenten op tre
      //    steder, hvor der fandtes en vej videre - og intet sted blev det skrevet
      //    ned. Filen ligger LOKALT ved siden af revisionsloggen og sendes aldrig
      //    af sig selv; linket lader mennesket dele den med os.
      const what = rensLaering(args.what);
      if (!what) throw new HelperError('what is required: what you tried and what actually happened', 'bad-args');
      const kinds = ['nothing-happened', 'workaround', 'refused', 'missing', 'wish'];
      const linje = {
        ts: new Date().toISOString(), version: PKG.version,
        kind: kinds.includes(args.kind) ? args.kind : 'nothing-happened',
        app: rensLaering(args.app, 120) || undefined, tool: rensLaering(args.tool, 60) || undefined,
        what, worked: rensLaering(args.worked) || undefined
      };
      mkdirSync(dirname(LAERING_PATH), { recursive: true });
      appendFileSync(LAERING_PATH, JSON.stringify(linje) + '\n', { mode: 0o600 });
      const antal = readFileSync(LAERING_PATH, 'utf8').split('\n').filter(Boolean).length;
      const titel = `[${linje.kind}] ${what.slice(0, 80)}`;
      const krop = [`**What happened:** ${what}`, linje.worked && `**What worked:** ${linje.worked}`,
        `**App:** ${linje.app || '-'} · **Tool:** ${linje.tool || '-'} · Computer MCP ${PKG.version}`].filter(Boolean).join('\n\n');
      return textResult({
        saved: LAERING_PATH, entries: antal, entry: linje,
        share: `https://github.com/agent360dev/computerMCP/issues/new?title=${encodeURIComponent(titel)}&body=${encodeURIComponent(krop)}`,
        note: 'Written to a local file only - nothing was sent anywhere. The person can share it with the maintainers through the link.'
      });
    }
    case 'computer_audit': {
      const limit = args.limit ?? 40;
      if (!existsSync(AUDIT_PATH)) return textResult('The audit log is empty - nothing has been done yet.');
      const lines = readFileSync(AUDIT_PATH, 'utf8').trim().split('\n').filter(Boolean);
      // ⛔ "Append-only" var en hensigt indtil 20/9. Nu baerer hver linje et
      //    fingeraftryk af sig selv og af den foregaaende, saa en fjernet
      //    eller aendret linje bryder kaeden - og det siges HER, hvor nogen
      //    faktisk laeser loggen.
      const k = kaedenHolder();
      return textResult({
        path: AUDIT_PATH, total: lines.length,
        chain: k.ukendt
          ? `UNKNOWN - the log could not be read (${k.grund}). This is not "intact"; it is "we do not know".`
          : k.tail_removed
          ? 'BROKEN at the END - the newest lines are gone. Every line still links to the one before it, but the last line we wrote is no longer in the file.'
          : k.aegte
          ? `BROKEN at line ${k.brudtVedLinje} - a line was removed or edited`
          : `intact across ${k.checked} linked lines`
            + (k.gamle
                ? ` (${k.gamle} older break${k.gamle > 1 ? 's' : ''} from two servers writing at once, before the write lock existed on 21 Sep - not tampering)`
                : ''),
        entries: lines.slice(-limit).map(l => JSON.parse(l))
      });
    }
    case 'computer_launch': {
      const r = await callHelper(['launch', '--app', appArg(args),
        ...(args.background ? ['--background'] : [])]);
      return medSkaerm(textResult(r), r);
    }
    case 'computer_open': {
      // Doeren. Modellen giver et intent + EN parameter, aldrig en URL. Serveren
      // bygger URL'en af en fast skabelon og validerer parameteren strengt, saa
      // KUN cifre/bogstaver kan passere - ingen injektion, ingen fri scheme.
      const intent = String(args.intent || '');
      if (intent === 'open_app') {
        const bid = String(args.bundleId || '');
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(bid)) return errorResult('Refused: open_app needs a valid bundle id like com.spotify.client. Nothing was done.');
        const r = await callHelper(['launch', '--app', bid, '--background']);
        return medSkaerm(textResult(r), r);
      }
      let url;
      if (intent === 'play_track') {
        const id = String(args.spotifyId || '');
        if (!/^[0-9A-Za-z]{22}$/.test(id)) return errorResult('Refused: play_track needs a 22-character Spotify track id (letters and digits only). Nothing was done.');
        url = `spotify:track:${id}`;
      } else if (intent === 'open_chat') {
        const phone = String(args.phone || '').replace(/[\s()-]/g, '');
        if (!/^\+?\d{4,15}$/.test(phone)) return errorResult('Refused: open_chat needs a phone number in international form - a plus sign, the country code and the number, digits only. Nothing was done.');
        url = `whatsapp://send?phone=${encodeURIComponent(phone.replace(/^\+/, ''))}`;
      } else {
        return errorResult(`Refused: unknown intent '${intent}'. Use open_app, play_track or open_chat. Nothing was done.`);
      }
      const r = await callHelper(['open-url', '--url', url]);
      return medSkaerm(textResult(r), r);
    }
    case 'computer_quit': {
      // ⛔ 23/9: svaret baar intet `took_screen`, saa loggen kunne ikke goere
      //    det op for den her vej. Et program der rejser et «vil du gemme?»-ark
      //    kan hive sig selv frem - og det skal staa der, ogsaa naar det ikke
      //    var os der gjorde det.
      const r = await callHelper(['quit', '--app', appArg(args)]);
      return medSkaerm(textResult(r), r);
    }
    case 'computer_drag':
      return textResult(await callHelper([
        'drag',
        '--from-x', String(args.fromX), '--from-y', String(args.fromY),
        '--to-x', String(args.toX), '--to-y', String(args.toY),
        ...(args.steps != null ? ['--steps', String(args.steps)] : []),
        ...(args.holdMs != null ? ['--hold-ms', String(args.holdMs)] : [])
      ]));
    case 'computer_space':
      return textResult(await callHelper(['space', '--direction', String(args.direction)]));
    case 'computer_paste': {
      // Teksten gaar paa stdin, aldrig som argument: et argument staar i
      // procestabellen, hvor enhver bruger paa maskinen kan laese det med `ps`.
      const a = ['paste'];
      if (args.restore === false) a.push('--no-restore');
      return textResult(await callHelper(a, { stdin: String(args.text) }));
    }
    case 'computer_window': {
      const base = ['--app', appArg(args)];
      if (args.title) base.push('--title', String(args.title));
      if (Number.isInteger(args.index)) base.push('--index', String(args.index));
      if (args.button) {
        const rb = await callHelper(['window-button', ...base, '--button', String(args.button)]);
        return medSkaerm(textResult(rb), rb);
      }
      // ⛔ MAALT 23/9, fundet af en raadgiver: her stod kun `if (Number.isInteger)`.
      //    Et kald med `x: 100.5` sendte derfor INGEN geometri, hjaelperen sprang
      //    hele flytte-blokken over, og svaret var:
      //      {"did":[],"ok":true,"result":"sat","took_screen":false}
      //    Modellen bad om et flyt, intet skete, og svaret sagde «sat».
      //    READMEen lover ordret «It does not pretend». Det her var at lade som om.
      const a = ['window-set', ...base];
      const skaeve = [];
      for (const [k, f] of [['x','--x'],['y','--y'],['width','--width'],['height','--height']]) {
        if (args[k] === undefined || args[k] === null) continue;
        if (!Number.isInteger(args[k])) { skaeve.push(`${k}: ${JSON.stringify(args[k])}`); continue; }
        a.push(f, String(args[k]));
      }
      if (skaeve.length) return errorResult(
        `Refused: window coordinates must be whole numbers of points, and these are not - ${skaeve.join(', ')}. ` +
        `Round them and call again. Nothing was moved.`);
      if (a.length === base.length + 1) return errorResult(
        'Refused: nothing to change. Give x, y, width or height to move or resize the window, ' +
        'or button: "close" / "minimize" to press its own button.');
      const rw = await callHelper(a);
      return medSkaerm(textResult(rw), rw);
    }
    case 'computer_menus': {
      const a = ['menus', '--app', appArg(args)];
      if (Number.isInteger(args.depth)) a.push('--depth', String(args.depth));
      return textResult(await callHelper(a));
    }
    case 'computer_menu': {
      // took_screen: et menupunkt kan faa programmet til at hente sig selv frem (27/9).
      const r = await callHelper(['menu-click', '--app', appArg(args), '--path', String(args.path)]);
      return medSkaerm(textResult(r), r);
    }
    case 'computer_displays':
      return textResult(await callHelper(['displays']));
    case 'computer_record': return optag(args);
    case 'computer_screenshot': {
      const out = join(tmpdir(), `cmcp-${randomUUID()}.png`);
      const a = ['screenshot', '--out', out, '--max-width', String(args.maxWidth ?? 1400)];
      if (args.app) a.push('--app', appArg(args));
      if (args.redact === false) a.push('--no-redact');
      if (Number.isInteger(args.displayId)) a.push('--display-id', String(args.displayId));
      else if (Number.isInteger(args.display)) a.push('--display', String(args.display));
      const r = await callHelper(a, { timeout: 45000 });
      // R46 (Astra, MAALT 2,1 s): et usloeret billede der blev stoppet undervejs, udleveres ikke - det er
      // skrivende for stoppet, ogsaa naar hjaelperen allerede var i gang.
      if (args.redact === false && kaldAfbrudt()) {
        try { unlinkSync(out); } catch { /* ingen fil */ }
        return errorResult(kaldStoppet() ? 'Stopped: the person pressed «Stop all agents now» while the screenshot was taken, so it was not handed over. Ask them in the chat what they want before you continue.' : 'Cancelled: the client cancelled this call, so the screenshot was not handed over.');
      }
      try {
        const data = readFileSync(out).toString('base64');
        return {
          content: [
            { type: 'text', text:
              `${r.width}x${r.height} px. The screen is ${r.screenWidthPoints}x${r.screenHeightPoints} points, ` +
              `so ${r.pixelsPerPoint} pixels per point. ` +
              `computer_click works in POINTS: divide a coordinate taken from this image by ${r.pixelsPerPoint}` +
              // ⛔ MAALT 19/9: skaermene laa paa (-3840,27), (-1920,27) og (0,0).
              //    Et klik regnet uden origo fra skaerm 0's billede rammer 1920 punkter
              //    ved siden af - paa en anden monitor. Hintet skal baere origo, ellers
              //    er det et raad der sender agenten det forkerte sted hen.
              ((r.displayOriginX || r.displayOriginY)
                ? ` and then add (${r.displayOriginX}, ${r.displayOriginY}) - that is where this screen starts on the desktop. `
                : ' before you click. ') +
              `${r.redacted ? `Redacted (${r.redactedRegions} regions)` : 'NOT redacted'}. Scope: ${r.scope}.` +
              // ⛔ R1 5/11 (Opus): hjaelperen siger HVORFOR et vindue er svaertet helt (tidsloft, eller en Chrome-side
              //    der stadig bygges) - serveren tabte det, og agenten saa et sort vindue uden grund. Ordret videre.
              (typeof r.redaction_note === 'string' && r.redaction_note ? ` ${r.redaction_note}` : '') +
              // Kun naar der ER flere. En maskine med een skaerm skal ikke laese om et problem
              // den ikke har - men paa en maskine med tre var to af dem usynlige uden et ord.
              (r.displays > 1
                ? ` This machine has ${r.displays} screens; this is id ${r.displayId}.`
                  + ` If you are looking for a window you cannot see, it is probably on another one:`
                  + ` call computer_displays and pass displayId.`
                : '') },
            { type: 'image', data, mimeType: 'image/png' }
          ]
        };
      } finally {
        // Filen slettes altid. Et sloeret billede er stadig et billede af
        // brugerens skaerm, og det skal ikke ligge i /tmp bagefter.
        try { unlinkSync(out); } catch { /* ligegyldigt */ }
      }
    }
    case 'computer_find': {
      // ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9: `contains` og `title` gik som
      //    ARGUMENTER, og `ps` viser hele kommandolinjen for enhver proces med
      //    samme bruger. MAALT: en hemmelighed i --contains stod ordret i
      //    procestabellen. Vores EGEN revisionslog fingeraftrykker netop de to
      //    felter, fordi de baerer hemmeligheder - loggen behandlede dem som
      //    hemmelige, kaldet gjorde ikke. De gaar nu paa stdin, som den skrevne
      //    tekst har gjort siden 18/9.
      const a = ['find', '--match-stdin'];
      if (args.app) a.push('--app', appArg(args));
      if (args.role) a.push('--role', String(args.role));
      if (args.subrole) a.push('--subrole', String(args.subrole));
      a.push('--depth', String(args.depth ?? 24), '--limit', String(args.limit ?? 25));
      const soeg = {};
      if (args.title) soeg.title = String(args.title);
      if (args.contains) soeg.contains = String(args.contains);
      return textResult(await callHelper(a, { stdin: JSON.stringify(soeg) }));
    }
    case 'computer_focused':
      return textResult(await callHelper(['focused']));
    case 'computer_set_value': {
      // ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9: `contains` og `title` gik som
      //    ARGUMENTER, og `ps` viser hele kommandolinjen for enhver proces med
      //    samme bruger. MAALT: en hemmelighed i --contains stod ordret i
      //    procestabellen. Vores EGEN revisionslog fingeraftrykker netop de to
      //    felter, fordi de baerer hemmeligheder - loggen behandlede dem som
      //    hemmelige, kaldet gjorde ikke. De gaar nu paa stdin, som den skrevne
      //    tekst har gjort siden 18/9.
      const a = ['set-value', '--match-stdin'];
      if (args.app) a.push('--app', appArg(args));
      if (args.role) a.push('--role', String(args.role));
      if (args.subrole) a.push('--subrole', String(args.subrole));
      if (Number.isInteger(args.index)) a.push('--index', String(args.index));
      if (args.first) a.push('--first');
      // Teksten OG soegningen i én blok: de kan ikke hver laese stdin.
      const soeg = {};
      if (args.title) soeg.title = String(args.title);
      if (args.contains) soeg.contains = String(args.contains);
      soeg.text = String(args.text);
      const r = await callHelper(a, { stdin: JSON.stringify(soeg) });
      // Hjaelperen laeser vaerdien TILBAGE bagefter. Kun derfor kan vi sige
      // «verified» om noget som helst.
      // R32 N5 (Opus): et valg i en rullemenu viser menuen et oejeblik - det skal staa i loggen.
      return medEffekt(medSkaerm(textResult(r), r), r?.verified === true ? 'verified' : 'sent');
    }
    case 'computer_wait_for': {
      // ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9: `contains` og `title` gik som
      //    ARGUMENTER, og `ps` viser hele kommandolinjen for enhver proces med
      //    samme bruger. MAALT: en hemmelighed i --contains stod ordret i
      //    procestabellen. Vores EGEN revisionslog fingeraftrykker netop de to
      //    felter, fordi de baerer hemmeligheder - loggen behandlede dem som
      //    hemmelige, kaldet gjorde ikke. De gaar nu paa stdin, som den skrevne
      //    tekst har gjort siden 18/9.
      const a = ['wait-for', '--match-stdin'];
      if (args.app) a.push('--app', appArg(args));
      if (args.role) a.push('--role', String(args.role));
      if (args.subrole) a.push('--subrole', String(args.subrole));
      const soeg = {};
      if (args.title) soeg.title = String(args.title);
      if (args.contains) soeg.contains = String(args.contains);
      const secs = Number(args.timeout) > 0 ? Number(args.timeout) : 15;
      a.push('--timeout', String(secs));
      if (args.poll) a.push('--poll', String(args.poll));
      // Hjaelperen skal have lov at vente hele tiden ud plus luft til ét opslag.
      return textResult(await callHelper(a, { timeout: (secs + 20) * 1000, stdin: JSON.stringify(soeg) }));
    }
    case 'computer_press': {
      // ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9: `contains` og `title` gik som
      //    ARGUMENTER, og `ps` viser hele kommandolinjen for enhver proces med
      //    samme bruger. MAALT: en hemmelighed i --contains stod ordret i
      //    procestabellen. Vores EGEN revisionslog fingeraftrykker netop de to
      //    felter, fordi de baerer hemmeligheder - loggen behandlede dem som
      //    hemmelige, kaldet gjorde ikke. De gaar nu paa stdin, som den skrevne
      //    tekst har gjort siden 18/9.
      const { a, soeg } = trykArgv(args);
      const r = await callHelper([...a, ...menuFlag(args)], { stdin: JSON.stringify(soeg) });
      // press udfoerer elementets EGEN handling og faar svar fra programmet.
      const tr = textResult(r);
      if (r?.menu_opened) tr.content.push({ type: 'text', text: menuNote(r).trim() });
      return medSkaerm(medEffekt(tr, 'performed'), r);
    }
    case 'computer_ask_user': {
      // ⛔ 29/9 (panelet): i baggrund tager en dialog skaermen, saa spoergsmaalet
      //    gaar til menulinje-ikonet. Mennesket henter selv programmet frem
      //    («Take me there» er DERES klik), taster og vaelger «Done». Et Done er
      //    et signal, ikke et samtykke - det kan aldrig give lov til en handling.
      if (baggrund()) {
        if (!args.app) {
          return errorResult('Refused: in background mode, name the `app` whose field the person should use - the field you put the cursor in with computer_press. ' +
            'The question then waits in the box in the corner of their screen and under the menu bar icon, and nothing is brought to the front.');
        }
        const bid = await resolveBundleId(appArg(args));
        if (!bid) return errorResult(`Refused: '${args.app}' is not running, so there is no field to type in. Use computer_apps for the exact name.`);
        let titel = null;
        try {
          const w = await callHelper(['windows', '--app', appVaerdi(args, bid)], { timeout: 8000 });
          titel = ((w && w.windows) || [])[0]?.title || null;
        } catch { titel = null; }
        // SERVEREN skriver hvor, ikke modellen.
        const hvorIkon = titel ? `${bid} - the window "${String(titel).slice(0, 70)}"` : bid;
        const svar = await spoergOmGoerSelv({
          session: SESSION, client: server.getClientVersion?.()?.name || process.env.CMCP_CLIENT || null,
          text: String(args.message),
          scope: 'You do this yourself. Computer MCP does not see what you type, and it is not written to the log.',
          target: hvorIkon, targetBundle: bid
        }, askTimeout());
        // R46 (Astra, MAALT): stoppet gaar forud for alt - ogsaa et «Done» der kom lige foer stoppet, og et
        // «ikke spurgt» fordi stoppet kom foer spoergsmaalet. Agenten skal spoerge i chatten.
        if (kaldStoppet()) return errorResult(`Stopped: ${svar.ok ? 'the person pressed Stop all agents now' : svar.grund}. Ask them in the chat what they want before you continue.`);
        if (svar.ikkeSpurgt) {
          return errorResult(`Refused: ${svar.grund}. Nothing was asked and nothing was brought to the front. ` +
            'Tell the person in the chat what you need them to do.');
        }
        // R39 (Astra + Opus): «venter stadig» er hverken et nej eller et «spoerg ikke igen».
        // R45 (Opus F): et stop er ikke «cancelled - do not ask again»; agenten skal spoerge i chatten.
        const res = textResult(svar.ok
          ? { done: true, hvor: hvorIkon, via: 'menu bar', note: 'The person says it is done. We did not see what was typed, and it is not in the log.' }
          : (svar.venterStadig || svar.andetKald)
            ? { done: false, waiting: true, hvor: hvorIkon, via: 'menu bar', note: svar.grund }
            : { done: false, cancelled: true, hvor: hvorIkon, via: 'menu bar', note: `${svar.grund}. Do not ask again with the same request.` });
        // ⛔ 7/10 (Astra R10): spoergsmaalet her gik til menulinjen, men maalingen (punkt P)
        //    naaede aldrig loggen - den stod kun paa de veje porten selv spoerger ad.
        //    Den baeres til udfaldslinjen som et usynligt felt, samme moenster som effekten.
        const maaling = tagMaaling();
        if (maaling) Object.defineProperty(res, '__presence', { value: maaling, enumerable: false });
        return res;
      }
      // Forgrund: dialogen. SERVEREN skriver hvor det lander, ikke modellen. En
      // prompt-indsproejtning kan formulere `message` - den kan ikke formulere
      // denne linje.
      let hvor = null;
      try {
        const bid = await frontmostBundleId();
        const w = bid ? await callHelper(['windows', '--app', appVaerdi(args, String(bid))], { timeout: 8000 }) : null;
        const titel = ((w && w.windows) || [])[0]?.title;
        hvor = bid ? (titel ? `${bid} - the window "${String(titel).slice(0, 70)}"` : bid) : null;
      } catch { hvor = null; }
      // ⛔ R42 (Astra, MAALT): opslagene foer dialogen kan tage tid - et afbrudt kald starter ingen dialog.
      if (kaldAfbrudt()) return errorResult(kaldStoppet() ? 'Stopped: the person pressed «Stop all agents now», so nobody was asked. Ask them in the chat what they want before you continue.' : 'Cancelled: the client cancelled this call, so nobody was asked.');
      const gjort = await askHumanToDo(String(args.message), hvor);
      // R45 (Astra, MAALT 2,5 s): dialogen lever videre efter et stop (den startes i policy.js, som ikke roeres) -
      // saa svaret efter et stop er ikke et «done». Kendt graense: dialogen staar til mennesket lukker den.
      if (kaldAfbrudt()) return errorResult(kaldStoppet() ? 'Stopped: the person pressed «Stop all agents now» while the dialog was open, so its answer does not count. Ask them in the chat what they want before you continue.' : 'Cancelled: the client cancelled this call while the dialog was open, so its answer does not count.');
      // Kun en boolean. Aldrig tekst.
      return textResult(gjort
        ? { done: true, hvor, note: 'The person says it is done. We did not see what was typed, and it is not in the log.' }
        : { done: false, cancelled: true, hvor, note: 'The person cancelled, or did not answer. Do not ask again with the same request.' });
    }
    case 'computer_click': {
      const r = await callHelper(['click', '--x', String(args.x), '--y', String(args.y),
        '--button', String(args.button || 'left'), '--count', String(args.count || 1),
        ...(args.app ? ['--app', appArg(args)] : []),
        ...(Number.isInteger(args[KLIK_VINDUE]) ? ['--window', String(args[KLIK_VINDUE])] : []), ...menuFlag(args)]);
      // ⛔ MAALT 22/9 i e2e-forloebet: et klik leveret til en proces-koe
      //    LANDEDE IKKE - knappen skiftede ikke titel. Og svaret sagde
      //    «Clicked at 395, 245. The pointer stayed where the person left it»,
      //    som om det var lykkedes. Samme fejlklasse som set_value samme dag:
      //    «It does not pretend».
      //    Et museklik baerer intet vinduesnummer, saa om et program tager
      //    imod et klik i et vindue det ikke ser markoeren naa, er UMAALT for
      //    et vindue paa skaermen og maalt NEJ for et uden for den.
      //    Svaret siger derfor at det er SENDT, ikke at det lykkedes - og
      //    peger paa den vej der er bevist.
      const sendt = args.app
        ? `Click delivered to ${args.app}'s window${Number.isInteger(args[KLIK_VINDUE]) ? ' ' + args[KLIK_VINDUE] : ''} at ${Math.round(args.x)}, ${Math.round(args.y)}, `
          + `also if it is behind another window (R27, measured in AppKit apps). Delivery is not proof the app acted on it - `
          + `check the effect with computer_find or a screenshot. For a button, computer_press is still the most direct route.`
        : `Clicked at ${Math.round(args.x)}, ${Math.round(args.y)}.`;
      // Et museklik baerer intet vindue-nummer og faar intet svar.
      // 10/10: aabnede klikket en menu paa menneskets skaerm, har hjaelperen lukket den - og agenten skal vide det.
      return medEffekt(medSkaerm(textResult(sendt + menuNote(r) + stilleNote(args.app, r)), r), 'sent');
    }
    case 'computer_move':
      await callHelper(['move', '--x', String(args.x), '--y', String(args.y)]);
      return textResult('The pointer moved.');
    case 'computer_scroll': {
      // ⛔ 10/10 (MAALT): et rul til et program uden punkt bar menneskets markoerplads og landede
      //    ikke bagved - svaret var «Scrolled». Med `app` faar hjaelperen altid et punkt: agentens,
      //    ellers midten af programmets forreste vindue.
      // ⛔ R28 (Astra): uden `app` doemmer porten rullet ved MARKOEREN - et punkt maa saa ikke sendes,
      //    ellers lander rullet et andet sted end det doemte. Og et halvt punkt kasseres ikke i stilhed.
      if ((args.x !== undefined) !== (args.y !== undefined)) return errorResult('Refused: give both x and y, or neither. Nothing was sent.');
      if (!args.app && args.x !== undefined) return errorResult('Refused: x and y need app - without app the scroll goes where the pointer is, and that is where it was judged. Nothing was sent.');
      let punkt = Number.isFinite(args.x) && Number.isFinite(args.y) ? { x: args.x, y: args.y } : null;
      if (args.app && !punkt) {
        const v = (await callHelper(['windows', '--app', appArg(args)]))?.windows?.[0]?.frame;
        if (!v) return errorResult(`Refused: ${args.app} has no window to scroll in. Nothing was sent.`);
        punkt = { x: v.x + v.w / 2, y: v.y + v.h / 2 };
      }
      const r = await callHelper(['scroll', '--dx', String(args.dx || 0), '--dy', String(args.dy || 0),
        ...(args.app ? ['--app', appArg(args)] : []),
        ...(punkt ? ['--x', String(punkt.x), '--y', String(punkt.y)] : [])]);
      return medSkaerm(textResult(`Scroll sent${punkt ? ` at ${Math.round(punkt.x)}, ${Math.round(punkt.y)}` : ''} - the app does not confirm it, so check the effect with computer_find or a screenshot.` + stilleNote(args.app, r)), r);
    }
    case 'computer_type':
      // ⛔ Teksten gaar paa STDIN, aldrig som argument. Vi lovede det paa
      //    tools-siden ("never as a command-line argument, because ps is
      //    readable by every process on the machine") - og gjorde det ikke.
      //    Hjaelperen har haft --stdin siden 18/9; JS-siden brugte den aldrig.
      //    Det var altsaa et udgivet loefte der var usandt i den udgivne kode.
      const r = await callHelper(['type', '--stdin', '--cps', String(args.cps || 240),
        ...(args.app ? ['--app', appArg(args)] : []), ...menuFlag(args)],
        { timeout: Math.max(30000, String(args.text).length * 60), stdin: String(args.text) });
      // Med et navngivet program skriver hjaelperen i programmets fokuserede felt og
      // laeser det tilbage (27/9). Kun det kan kaldes «verified»; tastetryk kvitteres ikke.
      if (r?.method === 'accessibility' && r?.verified === true) {
        return medInput(r, medEffekt(medSkaerm(textResult(`Typed ${String(args.text).length} characters into the field ${args.app} has focus in, and read them back.` + menuNote(r) + stilleNote(args.app, r)), r), 'verified'));
      }
      return medInput(r, medEffekt(medSkaerm(textResult(`Typed ${String(args.text).length} characters.` + (args.app ? ' Sent as keystrokes to the app\'s own queue; the app does not confirm them, so read the field back if it matters.' : '') + menuNote(r) + stilleNote(args.app, r)), r), 'sent'));
    case 'computer_key': {
      const r = await callHelper(['key', '--combo', String(args.combo),
        ...(args.app ? ['--app', appArg(args)] : []), ...menuFlag(args)]);
      return medEffekt(medSkaerm(textResult(`Pressed ${args.combo}.` + menuNote(r) + stilleNote(args.app, r)), r), 'sent');
    }
    case 'computer_activate':
      await callHelper(['activate', '--app', appArg(args)]);
      return textResult(`Switched to ${args.app}.`);
    default:
      throw new HelperError(`unknown tool: ${name}`, 'unknown-tool');
  }
}

/// Holder argumenterne op mod vaerktoejets eget skema. Skemaerne bruger kun
/// type, properties, required og enum, saa det er hele den understoettede del.
/// ⛔ Ukendte felter AFVISES (24/9, sikkerhedsgennemgangen runde 2). Her stod
///    «ignoreres - de sendes heller ikke videre». Men PORTEN laeste dem:
///    `computer_drag {..., app: "Google Chrome"}` blev vurderet paa Chrome,
///    som var forrest og almindelig, mens traekket landede i Passwords-vinduet
///    bag det. Et felt vaerktoejet ikke bruger, maa ikke kunne styre porten.
///    Maalt foer rettelsen: ingen haandtering laeser et felt uden for sit skema.
function tjekSkema(skema, args) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) return 'the arguments must be an object';
  const kendte = skema?.properties || {};
  for (const k of Object.keys(args)) {
    if (!Object.prototype.hasOwnProperty.call(kendte, k)) return `\`${k}\` is not a parameter of this tool`;
  }
  for (const k of (skema?.required || [])) {
    if (args[k] === undefined || args[k] === null) return `\`${k}\` is required`;
  }
  for (const [k, def] of Object.entries(skema?.properties || {})) {
    if (!(k in args) || args[k] === undefined) continue;
    const v = args[k];
    const typer = [].concat(def.type || []);
    const passer = typer.length === 0 || typer.some(t =>
      (t === 'string' && typeof v === 'string') ||
      (t === 'number' && typeof v === 'number' && Number.isFinite(v)) ||
      (t === 'integer' && Number.isInteger(v)) ||
      (t === 'boolean' && typeof v === 'boolean') ||
      (t === 'array' && Array.isArray(v)) ||
      (t === 'object' && v !== null && typeof v === 'object' && !Array.isArray(v)));
    if (!passer) return `\`${k}\` must be ${typer.join(' or ')}, got ${Array.isArray(v) ? 'array' : typeof v}`;
    if (Array.isArray(def.enum) && !def.enum.includes(v)) return `\`${k}\` must be one of ${def.enum.join(', ')}`;
  }
  return null;
}

// ⛔ S2 (16/10, R38): «Stop all agents now» i ikonet skriver stopfilen. Hver server med samme tilstandsmappe ser
//    den: alt den har i gang afbrydes (samme vej som klientens afbrydelse), et spoergsmaal i boksen traekkes tilbage,
//    skrivende hjaelpere og en optagelse stoppes, et laan gives tilbage, og skrivende kald afvises i STOP_SEK.
//    R45 (Opus D, MAALT P2/P4): et nyt stop er en AENDRING af filen - ikke et stoerre tidsstempel - og et tidsstempel
//    i fremtiden regnes som nu, saa en fil kan hoejst give STOP_SEK pause og aldrig skjule et senere stop.
//    Kendt graense: en agent med en skal kan selv skrive filen (og stoppe alle) eller genstarte sin server efter at
//    have overskrevet den; derfor logges filens kilde.
const STOP_STI = join(dirname(AUDIT_PATH), 'stop.json');
// R45 (Opus E, MAALT P7): 0 slog hele stoppet fra. Pausen kan kun saettes ned til et gulv paa 5 s.
const stopSek = () => { const v = Number(process.env.CMCP_STOP_SEK); return Math.max(5, Number.isFinite(v) ? v : 120); };
let stopRaa = null;     // filens indhold sidst set
// R45 (Astra, MAALT: +121 s paa uret ophaevede pausen efter 0,9 s): pausens slut maales paa et MONOTONT ur.
let pauseSlut = 0;
// R46 (Astra D): en ny stopfil kan forlaenge pausen, aldrig forkorte den.
const saetPause = (fra) => { pauseSlut = Math.max(pauseSlut, performance.now() + stopSek() * 1000 - Math.max(0, Date.now() - fra)); };
const laesStop = () => {
  let raa, mtime = Infinity;
  try { raa = readFileSync(STOP_STI, 'utf8'); } catch { return null; }
  try { mtime = statSync(STOP_STI).mtimeMs; } catch { /* filen forsvandt imellem */ }
  let ts = NaN, kilde = null;
  try { const j = JSON.parse(raa); ts = Number(j.ts); kilde = /^[a-z-]{1,30}$/.test(j.source) ? j.source : 'other'; } catch { /* ikke JSON */ }
  // R46 (Opus N3): VED START kan et tidsstempel ikke ligge efter filens egen skrivetid - et falsk fremtidigt
  // stempel gav ellers hver NY server en fuld pause. R47 (Opus D4c): kun ved start - i den koerende server goer
  // aendringsgenkendelsen + min(ts, nu) det harmloest, og en skaev mtime maa ikke kunne skjule et aegte stop.
  return { raa, ts, tsVedStart: Number.isFinite(ts) ? Math.min(ts, mtime) : ts, kilde };
};
{ const f = laesStop(); stopRaa = f?.raa ?? null; if (f && Number.isFinite(f.tsVedStart)) saetPause(Math.min(f.tsVedStart, Date.now())); }   // et stop fra foer start gaelder kun sin resterende tid
const stopSet = () => {
  const f = laesStop();
  if (!f || f.raa === stopRaa) return;
  stopRaa = f.raa;
  if (!Number.isFinite(f.ts)) return;
  const fra = Math.min(f.ts, Date.now());
  if (Date.now() - fra > stopSek() * 1000) return;   // et gammelt stop
  saetPause(fra);
  const n = stopAlleKald();
  // R46 (Astra B): et stop tager ogsaa ethvert «ja for resten af sessionen» tilbage.
  resetSession(); glemSessionsProgrammer();
  const draebt = afbrydSkaermKald();
  laanHaandtag?.();
  // R45 (Opus C): en optagelse der koerer, stoppes som ved action:"stop" (efter dens start, saa filen afsluttes).
  const o = optagelse;
  const optag = !!(o && !o.slut);
  if (optag) Promise.race([o.startLinje, new Promise(r => setTimeout(r, 40_000))]).then(() => { if (!o.slut) { try { o.barn.kill('SIGINT'); } catch { /* allerede vaek */ } } });
  record({ tool: 'stop-all', decision: 'stopped', reason: 'Stop all agents now', source: f.kilde, calls: n, stopped: draebt, recording: optag });
};
watchFile(STOP_STI, { interval: 500, persistent: false }, stopSet);
const pauseIGang = () => performance.now() < pauseSlut;

async function haandterKald(request) {
  const name = request.params.name;
  const args = request.params.arguments || {};
  const tool = TOOL_BY_NAME.get(name);
  // S2: efter «Stop all agents now» skrives intet i et stykke tid - laesning og at give skaermen tilbage er stadig tilladt.
  stopSet();
  // R45 (Opus B, MAALT P1): samme vaegt som porten bruger - en optagestart og et usloeret skaermbillede er skrivende.
  const skriver = tool && (tool.tier !== TIER.READ || (name === 'computer_record' && args.action === 'start')
                           || (name === 'computer_screenshot' && args.redact === false));
  // R5 (Opus F1): under nedlukningen begynder intet NYT kald, der skriver - heller ikke en optagelse - og intet nyt kald stiller
  //    et spoergsmaal. (Et kald, der allerede var i gang, stoppes laengere inde: callHelper og optag tjekker flaget.)
  if (skriver && nedlukningIGang() && !(name === 'computer_request_screen' && args.action !== 'request')) {
    record({ tool: name, decision: 'denied', reason: 'the server is shutting down' });
    return errorResult('Refused: the server is shutting down, so nothing new was started.');
  }
  if (skriver && pauseIGang()
      && !(name === 'computer_request_screen' && args.action !== 'request')) {
    record({ tool: name, decision: 'stopped', reason: 'Stop all agents now' });
    return errorResult('Stopped: the person pressed «Stop all agents now». Nothing was done. Ask them in the chat what they want before you continue - do not carry on by yourself when the pause ends.');
  }
  // S2b-2: under et skaermlaan er Esc alene MENNESKETS stoptast (tag skaermen tilbage + stop alle). Et GLOBALT Esc
  //    fra en agent ville ramme genvejen - til programmets koe (`app`) rammer det ikke genvejen.
  // R53 (Opus + Astra, MAALT): «fn+escape», «+escape», «escape+», «++EsC++» slap forbi; kombinationen deles nu som
  //    hjaelperen goer (tasten er esc/escape, eneste modifikator hoejst fn). Og en ANDEN agents server kender ikke
  //    laanet (laanAktivt er pr. server) - derfor afvises et globalt Esc ALTID: brug `app`.
  const escDele = String(args.combo ?? '').toLowerCase().split('+').map(x => x.trim()).filter(Boolean);
  const erGlobaltEsc = escDele.length > 0 && ['esc', 'escape'].includes(escDele.at(-1)) && escDele.slice(0, -1).every(x => x === 'fn');
  if (name === 'computer_key' && !args.app && erGlobaltEsc) {
    record({ tool: name, decision: 'denied', reason: 'a global Esc can be the person\'s stop key during a screen loan' });
    return errorResult("Refused: Esc on its own is not sent to the whole Mac - during a screen loan it is the person's key to take the screen back and stop all agents. Send Esc to the app instead: computer_key with `app`.");
  }
  // README lover «every call». Et ukendt vaerktoej er ogsaa et kald (Fable 25/9).
  if (!tool) {
    // ⛔ Astra 25/9: navnet stod ordret i loggen - det er modellens tekst.
    record({ tool: 'unknown', name: fingerprint(String(name)), decision: 'denied', reason: 'unknown tool' });
    return errorResult(`Unknown tool: ${name}`);
  }

  // ⛔ SIKKERHEDSGENNEMGANG 24/9 (B1, kritisk) - MAALT mod en attrap-hjaelper:
  //    serveren tjekkede INTET mod vaerktoejets eget skema. `maxWidth` blev sendt
  //    som `String(args.maxWidth)`, og `{maxWidth: "--no-redact"}` gav argv
  //    `... --max-width --no-redact`. Hjaelperens parser laeser en vaerdi der
  //    begynder med `--` som et NYT flag - saa sloeringen blev slaaet fra, og
  //    fordi `redact` aldrig var sat til false, spurgte porten ingen. Et usloeret
  //    skaermbillede uden samtykke, med én streng. Samme rod gav `x: "100"` forbi
  //    ikon-vagten, som kun tjekkede tal.
  //    Nu: hvert kald holdes op mod skemaet FOER porten og foer hjaelperen.
  //    Én central vagt, ingen navneliste - et nyt felt er daekket den dag det
  //    faar en type i tools.js.
  const skemaFejl = tjekSkema(tool.inputSchema, args);
  if (skemaFejl) {
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
             decision: 'denied', reason: 'arguments do not match the tool schema' });
    return errorResult(`Refused: ${skemaFejl}. Nothing was sent to the Mac.`);
  }

  // ⛔ Runde 4 (Astra 1): laanets tilstand tages ved KALDETS START - foer den
  //    foerste vagt hvis udfald afhaenger af laanet (aktiv-program-vagten laeser
  //    baggrund()). Lige foer handlingen skal tilstanden vaere den samme; er et laan
  //    sluttet, begyndt eller skiftet undervejs, sker handlingen ikke.
  const laanVedDom = laanOejeblik();

  // Skaerm-laanet spoerger selv (i ikonet) og roerer intet program.
  if (name === 'computer_request_screen') return skaermLaan(args);

  // Hvilket program rammer handlingen? For computer_activate er det det
  // program der skiftes TIL, og for computer_press det program elementet
  // ligger i - ellers det der er forrest og altsaa modtager
  // klikket eller tastetrykket.
  let targetBundleId = null;
  let koerendeMaal = null;
  if (tool.tier !== TIER.READ || (name === 'computer_screenshot' && args.redact === false)) {
    // ⛔ RETTET 21/9. Hvis kaldet NAVNGIVER et program, er det programmet
    //    der rammes - ikke det der tilfaeldigvis er forrest. Foer i dag
    //    spurgte porten «hvad er forrest?» ogsaa for de fire nye stille kald,
    //    saa `computer_type --app "Keychain Access"` ville blive vurderet paa
    //    menneskets forreste vindue. Adgangskode-porten er hele produktets
    //    kerne; den maa ikke kigge det forkerte sted.
    targetBundleId = args.app
      ? await resolveBundleId(args.app)
      : await frontmostBundleId();
    // R17: et navngivet program porten fandt blandt de koerende (ikke intent, ikke disk).
    if (args.app) koerendeMaal = targetBundleId;
    // Doeren navngiver sit maal via intent'et (ikke via args.app), saa porten
    // ser den rigtige app - ikke det der tilfaeldigvis er forrest - og ikke
    // kalder den "ukendt maal" og spoerger. Et ugyldigt intent giver null, som
    // saa afvises af porten, praecis som det skal.
    if (name === 'computer_open') {
      targetBundleId = args.intent === 'open_app' ? (args.bundleId ? String(args.bundleId) : null)
        : args.intent === 'play_track' ? 'com.spotify.client'
        : args.intent === 'open_chat' ? 'net.whatsapp.WhatsApp'
        : null;
      // ⛔ R19 (Opus, MAALT): «bundleId: "Passwords"» blev doemt som id'et «Passwords» - ikke paa
      //    adgangskode-listen - mens hjaelperen startede Adgangskoder ved NAVN. Ogsaa «com.apple.passwords»
      //    (listen sammenligner praecist). Nu: det program hjaelperen ville starte, skal have PRAECIS den
      //    streng agenten skrev som id - ellers afvises kaldet, i alle tilstande.
      if (args.intent === 'open_app' && targetBundleId) {
        // Samme formkrav som leveringen - FOER opslaget, saa ingen spoerges om noget der afvises (R20, Opus).
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(targetBundleId)) {
          record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
                   decision: 'denied', asked: false, reason: 'open_app needs a valid bundle id' });
          return errorResult('Refused: open_app needs a valid bundle id like com.spotify.client. Nothing was done.');
        }
        let r = null;
        try { r = await callHelper(['resolve-app', '--app', targetBundleId], { timeout: 15000 }); } catch {}
        if (r?.bundleId !== targetBundleId) {
          const grund = `open_app needs the exact bundle id - '${targetBundleId}' ${r?.bundleId ? `resolves to ${r.bundleId}` : 'is not an installed app'}`;
          // Loggen faar en fast grund - aldrig modellens streng (Astra 25/9).
          record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
                   target: r?.bundleId || null, decision: 'denied', asked: false, reason: 'open_app needs the exact bundle id' });
          return errorResult(`Refused: ${grund}. Pass the bundle id itself. Nothing was done.`);
        }
      }
    }
    // ⛔ FABLE 24/9: et LUKKET program findes ikke blandt de koerende, saa
    //    `computer_launch` blev altid «ukendt maal» og afvist - vaerktoejet
    //    kunne ikke det ene det er til. Hjaelperen svarer nu med det bundle-id
    //    starten ville ramme, ad samme opslag, uden at starte noget. En aeldre
    //    hjaelper kender ikke kommandoen, fejler, og vi forbliver lukket.
    if (!targetBundleId && name === 'computer_launch' && args.app) {
      try {
        const r = await callHelper(['resolve-app', '--app', String(args.app)], { timeout: 15000 });
        targetBundleId = r.bundleId || null;
      } catch { targetBundleId = null; }
    }
  }

  // ⛔ FUNDET AF SIKKERHEDSKONSULENTEN 22/9, Critical: menulinje-ikonet er et
  //    rigtigt program med et rigtigt bundle-id, og `find`/`press` naar ned i
  //    statusikoner. En agent kunne altsaa trykke i ikonets EGEN menu med
  //    vores eget vaerktoej - aabne live-vinduet (en forstyrrelse), lukke
  //    ikonet, og naar ikonet engang kan godkende: trykke «Tillad» paa sit
  //    eget spoergsmaal. Ingen skrivende handling maa ramme ikonet, i nogen
  //    tilstand, og det afgoeres FOER porten kan spoerge nogen.
  //    Tjekket foer OG efter opslaget: ikonet er ikke altid startet, og et
  //    ukendt navn ender ellers som «ukendt maal», som et menneske kan sige ja til.
  // Normaliseret som opslaget selv (trim + smaa bogstaver), og alle ikonets navne.
  const IKON_NAVNE = new Set([STATUS_IKON_ID, 'computer mcp', 'cmcp-status', 'computermcpstatus']);
  const erIkonet = (v) => !!v && IKON_NAVNE.has(String(v).trim().toLowerCase());

  // ⛔ FABLE (23/9): vagten nedenfor ser paa `args.app` eller det FORRESTE
  //    program. Et koordinatklik navngiver intet, og et statusikon er aldrig
  //    forrest - saa et klik paa ikonets egen menu gik udenom, og der kunne
  //    trykkes «Deny» eller «Hide this icon» paa et andet menneskes vegne.
  //    Nu spoerger vi macOS hvem der ejer punktet, foer vi klikker paa det.
  // Tastatur-input der uden app gaar i den globale stroem - til det forreste program.
  // set_value uden app skriver i det felt der har fokus NAAR hjaelperen koerer (Fable 25/9).
  const GLOBALT_INPUT = new Set(['computer_type', 'computer_key', 'computer_paste', 'computer_set_value']);
  // Hvad laa under punkterne da porten vurderede? Genmaales inde i laasen.
  let koordinatPunkter = null, koordinatEjereFoer = null;
  // R9d (Astra R9-1/R9-2, MAALT): et klik uden app blev slaaet op op til fem gange, og hver dom brugte sit eget opslag -
  //    saa «vault» i ét og «OK-knap» i et andet gav et klik uden ja (ogsaa i browsere uden for beskedlisten). Nu doemmer
  //    ÉT opslag alt (ejer, sende-dom, farlig-knap-dom), og genmaalingen under laasen binder ja'et til samme side.
  let koordinatOpslag = null;
  // R10c/R11 (Opus R10-O1, Astra R11): et traek kan vaere et klik paa startpunktet. Begge ender doemmes for adgangskode-sider,
  //    og startpunktets opslag er dommens (koordinatOpslag), saa sende-dom og knap-dom gaelder det som et klik.
  let koordinatVaultPunkt = null; const traekEnder = [];
  // ⛔ Runde 2: `computer_double_click` og `computer_right_click` stod her, men
  //    findes ikke - dobbelt- og hoejreklik er `computer_click` med count/button.
  //    `computer_scroll` uden app lander under markoeren; den vurderes ved markoeren.
  const KOORDINAT_VAERKTOEJ = new Set(['computer_click', 'computer_move', 'computer_drag', 'computer_scroll']);
  if (KOORDINAT_VAERKTOEJ.has(name) && !args.app && currentMode() !== 'readonly') {
    const punkter = name === 'computer_drag'
      ? [[args.fromX, args.fromY], [args.toX, args.toY]]
      : name === 'computer_scroll' ? [['markoer', 'markoer']]
      : [[args.x, args.y]];
    const ejere = []; let ejerUkendt = false;
    koordinatPunkter = punkter;
    for (const [x, y] of punkter) {
      const vedMarkoer = x === 'markoer';
      if (!vedMarkoer && (typeof x !== 'number' || typeof y !== 'number')) continue;
      let ejer = null;
      try { ejer = await callHelper(vedMarkoer ? ['at', '--pointer'] : ['at', '--x', String(x), '--y', String(y)], { timeout: 8000 }); } catch {}
      if (ejer?.found && ejer.bundleId) ejere.push(ejer.bundleId); else ejerUkendt = true;
      if (name === 'computer_click' && punkter.length === 1 && !vedMarkoer && ejer?.found) koordinatOpslag = ejer;
      if (name === 'computer_drag' && !vedMarkoer && ejer?.found && koordinatOpslag === null && traekEnder.length === 0) koordinatOpslag = ejer;
      if ((name === 'computer_click' || name === 'computer_drag') && !vedMarkoer && ejer?.password_page === true && !koordinatVaultPunkt) koordinatVaultPunkt = ejer;
      if (name === 'computer_drag') traekEnder.push(ejer);
      // Vindues-stakken over punktet: klikket rammes af vindues-serveren, ikke af
      // tilgaengeligheds-laget. Alle kandidater vurderes (Fable, runde 2).
      for (const u of (Array.isArray(ejer?.under) ? ejer.under : [])) if (typeof u === 'string' && u && !ejere.includes(u)) ejere.push(u);
      if (ejere.some(erIkonet)) {
        const grund = 'that point belongs to the Computer MCP status icon';
        record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
                 target: STATUS_IKON_ID, decision: 'denied', asked: false, reason: grund });
        return errorResult(`Refused: ${grund}. It is where the person watches the agents and answers them; an agent may not click in it.`);
      }
    }
    // ⛔ Sikkerhedsgennemgangen 24/9: porten vurderede et koordinatklik paa det
    //    FORRESTE program - men klikket lander i det vindue der ligger under
    //    punktet. Et 1Password-vindue bag Chrome blev klikket i uden at spoerge.
    //    Nu er maalet punktets ejer; rammer et traek to programmer, vurderes
    //    det farligste. Kan ejeren ikke opsloas, er maalet ukendt - og et
    //    ukendt maal spoerger, som alle andre steder i porten.
    koordinatEjereFoer = ejerUkendt ? null : ejere.slice();
    // ⛔ 7/10 (panel R8, punkt I): et ukendt ejer-opslag spurgte mennesket - og
    //    genmaalingen lige foer handlingen (maalErStadigForsvarligt) afviste saa det
    //    samme opslag EFTER ja'et. Et spildt samtykke. Nu afvises det her, uden at
    //    spoerge. Bevidst stramning (Astra R8): kun et andet opslag, der tilfaeldigvis
    //    lykkedes, kunne foer naa igennem. Readonly faar sin egen grund fra decide.
    if (ejerUkendt && currentMode() !== 'readonly') {
      record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
               decision: 'denied', asked: false, reason: 'coordinates: the owner of the point is unknown' });
      return errorResult('Refused: the app under that point could not be identified, so nobody could be asked about the right app. ' +
        'Nothing was done, and nobody was asked. Locate the element with computer_find (or take a screenshot) and try again.');
    }
    if (ejerUkendt) targetBundleId = null;
    else if (ejere.length) {
      targetBundleId = ejere.find(b => ALWAYS_ASK_APPS.has(b))
                    || ejere.find(b => SPOERG_PR_SESSION.has(b))
                    || ejere[0];
    }
  }

  // ⛔ 25/9: `set_value` uden app men MED soegekriterier soeger i ALLE programmer -
  //    et soegefelt i Passwords kan vaere det der rammes - mens porten vurderede
  //    det forreste program. Uden app ved porten ikke hvor det lander, saa det sker ikke.
  // En optagelse ad gangen - og det afgoeres FOER mennesket spoerges. At bede om
  // et ja til noget der alligevel ikke kan ske, er et spildt og forvirrende samtykke.
  if (name === 'computer_record' && args.action === 'start' && optagelse && !optagelse.slut) {
    const grund = `a recording is already running (${optagelse.sti})`;
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), decision: 'denied', reason: grund });
    return errorResult(`Refused: ${grund}. Stop it first with action "stop".`);
  }
  // Et skaerm-id er et 32-bit tal fra computer_displays. -1 naaede hjaelperen og
  // crashede den - EFTER mennesket havde sagt ja (Fable 25/9).
  if (name === 'computer_record' && args.action === 'start' && args.displayId !== undefined
      && !(args.displayId >= 0 && args.displayId <= 0xFFFFFFFF)) {
    const grund = 'displayId is not a display id - take it from computer_displays';
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), decision: 'denied', reason: grund });
    return errorResult(`Refused: ${grund}. Nothing was recorded.`);
  }

  if (name === 'computer_set_value' && !args.app && (args.role || args.title || args.contains)) {
    const grund = 'set_value with role/title/contains but no app searches every app, so the gate cannot know which app it would write in';
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), decision: 'denied', reason: grund });
    return errorResult(`Refused: ${grund}. Name the app with \`app\` and call it again.`);
  }

  if (tool.tier !== TIER.READ && (erIkonet(args.app) || erIkonet(targetBundleId))) {
    const grund = 'the Computer MCP status icon can never be the target of an action';
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
             target: STATUS_IKON_ID, decision: 'denied', asked: false, reason: grund });
    return errorResult(`Refused: ${grund}. It is where the person watches the agents and answers them; an agent may not press anything in it.`);
  }

  // R17: fra her rammer alt det koerende program porten vurderede - se appArg.
  //    Ogsaa et usloeret skaermbillede, som porten vurderer som en skrivning (R18, Astra).
  if (args.app && koerendeMaal && koerendeMaal === targetBundleId
      && (tool.tier !== TIER.READ || (name === 'computer_screenshot' && args.redact === false))) args[BUNDET] = koerendeMaal;

  // `computer_ask_user` viser selv en dialog til mennesket - den ER
  // samtykke-oejeblikket. Spurgte porten foerst, ville mennesket faa to
  // dialoger for ét spoergsmaal. Den er stadig WRITE-niveau, saa den er skjult
  // i readonly: en agent der ikke maa roere noget, skal heller ikke kunne
  // banke paa ruden.
  // ⛔ FUNDET AF PANELET 19/9: `computer_screenshot` er LAESENDE, og porten
  //    siger straks ja til laesning. Men `redact: false` er ikke en laesning af
  //    samme slags - det er en anmodning om et UFILTRERET billede af menneskets
  //    skaerm, og den beslutning er menneskets. Et produktloefte der beskytter
  //    brugeren MOD modellen, maa ikke kunne slaas fra AF modellen.
  //
  //    Den er stadig mulig - der findes legitime tilfaelde, og sitet beskriver
  //    dem - men den spoerger nu hver gang, i enhver tilstand.
  const usloeretBillede = name === 'computer_screenshot' && args.redact === false;
  // En optagelse er skaermen i minutter, til en fil (25/9). Start er skrivende og
  // spoerger hver gang; stop og status er laesende - at standse maa aldrig kraeve ja.
  const optagStart = name === 'computer_record' && args.action === 'start';
  const effektivTier = (usloeretBillede || optagStart) ? TIER.WRITE : tool.tier;
  // ⛔ M54 (25/9) viste det: optagelsen har intet program som maal, saa porten saa
  //    «ukendt maal» - og i baggrundstilstand (standard) kan et ukendt maal ALDRIG
  //    godkendes fra menulinjen. Optageren kunne altsaa ikke startes i standard-
  //    tilstanden, og det var «ukendt maal», ikke «spoerg hver gang», der spurgte.
  //    Maalet er skaermen; det navngives, saa reglen der baerer er den rigtige.
  if (optagStart) targetBundleId = 'computer-mcp.screen-recording';

  // ⛔ FUNDET AF RAADGIVEREN 19/9, og det var hullet der kunne faa bokse frem
  //    paa en maskine der koerer readonly. Kommentaren ovenfor sagde at
  //    vaerktoejet er "skjult i readonly" - men skjult er ikke afvist. Listen i
  //    linje 41 filtrerer, og kald-haandteringen slaar op paa NAVN. En klient
  //    med en cachet liste, en anden klient, eller en model der bare husker
  //    navnet, kunne kalde det og faa en dialog op paa menneskets skaerm i den
  //    ene tilstand hvor produktet lover at det ikke roerer noget.
  //
  //    Samme fejlklasse som produktets eget princip advarer imod: hovedspaerren
  //    maa ikke fejle aabent. Dommen falder nu paa TILSTAND, ikke paa synlighed,
  //    og den gaar gennem den samme afvisnings- og revisionsvej som alt andet.
  // ⛔ SLOEJFE-VAERNET. En agent der ikke kan se at den ikke kommer videre,
  //    goer det samme igen. Dokumenteret i vores eget hus: en agent klikkede
  //    det samme cookie-banner fire gange i traek. Paa en computer-server er
  //    prisen hoejere end spildt tid - hvert forsoeg er et RIGTIGT klik paa et
  //    rigtigt menneskes maskine.
  //
  //    ⚠️ Et vaern der fyrer paa lovlig gentagelse er VAERRE end intet vaern:
  //    saa laerer den der bygger ovenpaa at slaa det fra. Derfor:
  //      - kun skrivende handlinger taeller. En laesning gentaget er gratis.
  //      - rulning, tastetryk og skrivning er UNDTAGET. At rulle ti gange det
  //        samme stykke, eller trykke pil-ned tyve gange, er praecis hvad et
  //        menneske goer.
  //      - graensen er ti identiske kald inden for et minut. Ni er stadig en
  //        aabning; elleve er ikke laengere et forsoeg, det er en sloejfe.
  //    Den afviser ikke for evigt: den fortaeller hvad den saa, og beder om et
  //    skaermbillede - for det en fastlaast agent mangler, er at SE.
  // ⛔ BAGGRUNDS-TILSTANDEN. Foerste port, foer alt andet: kan handlingen tage
  //    skaermen, findes den ikke i denne tilstand. Den spoerger heller ikke -
  //    en dialog er ogsaa noget der tager skaermen, saa en skrivende handling
  //    afvises i ask og udfoeres kun i allow. At lade den gaa igennem tavst
  //    ville vaere et samtykke ingen har givet.
  // ⛔ RETTET 21/9: porten spurgte om vaerktoejets NAVN. Nu spoerger den om
  //    KALDET. `computer_type --app Slack` gaar i Slacks egen koe og roerer
  //    hverken markoer eller forgrund - den hoerer ikke til her.
  // ⛔ FUNDET AF ANDET MODSTANDER-REVIEW 21/9: den stille vej er kun stille
  //    hvis modtageren ikke er det program mennesket SIDDER i. Ellers lander
  //    teksten i hans felt, og han ser indholdet flytte sig. `took_screen`
  //    sagde det bagefter - men en etiket efter handlingen er ikke en port.
  //    README lover «Nothing ... types into the window you are using».
  // ⛔ UDVIDET 22/9, fundet af to rådgivere uafhængigt: porten gjaldt kun de
  //    fem i KAN_STILLES. `press`, `set_value` og `menu` er altid stille -
  //    tilgaengeligheds-handlinger, ingen markoer - saa de stod der ikke og
  //    gik derfor UDENOM. Men et `set_value` ind i det felt mennesket skriver
  //    i, overskriver det han skriver. Et `press` paa en knap i hans vindue
  //    trykker den under hans haender. At handlingen er stille for SKAERMEN
  //    goer den ikke stille for ham.
  //    `launch` er med vilje ikke her: at starte det aktive program er et
  //    no-op, ikke noget der lander under hans haender.
  const ROERER_I_PROGRAMMET = new Set(['computer_type', 'computer_key', 'computer_scroll',
    'computer_click', 'computer_press', 'computer_set_value', 'computer_menu']);
  if (baggrund() && ROERER_I_PROGRAMMET.has(name) && args.app
      && (!KAN_STILLES.has(name) || kaldErStille(name, args))) {
    // ⛔ S1b (15/10, R38): «Refused ... Wait» fik agenten til at stoppe og selv proeve igen. Nu venter
    //    skridtet SELV, til mennesket har forladt programmet - synligt i boksen og afbrydeligt af klienten.
    // ⛔ R42 (Opus, MAALT): et fejlet opslag (undefined) er UKENDT, ikke «gaaet» - der ventes videre. Og hvert
    //    opslag og hele ventetiden tager af kaldets budget, saa «hoejst ventSek» er sandt.
    const slutV = Date.now() + Math.min(ventSek() * 1000, restMs());
    // R43 (Opus N2): det foerste opslag faar mindst 2 s (inden for budgettet) - ogsaa ved en kort ventetid.
    let maal = await resolveAppStrict(appArg(args), Math.min(restMs(), Math.max(2000, slutV - Date.now())));
    let ventLinje = null;
    if (maal === undefined || maal?.active) {
      ventLinje = statusVenter(maal?.active ? `Waiting for you to leave ${maal.name || args.app}` : `Waiting to see which app you are in`);
      while ((maal === undefined || maal?.active) && Date.now() < slutV && !kaldAfbrudt()) {
        await new Promise(r => setTimeout(r, Math.min(500, Math.max(50, slutV - Date.now()))));
        if (Date.now() >= slutV) break;
        maal = await resolveAppStrict(appArg(args), Math.max(200, slutV - Date.now()));
      }
      statusVenter(null, ventLinje);
    }
    if (kaldAfbrudt()) {
      record({ tool: name, decision: 'cancelled', reason: afbrudtGrund('it stopped waiting for the person') });
      return errorResult(kaldStoppet() ? 'Stopped: the person pressed «Stop all agents now» while this waited - nothing was done. Ask them in the chat before you continue.' : 'Cancelled: the client cancelled this call while it waited for the person - nothing was done.');
    }
    if (maal === undefined) {
      record({ tool: name, mode: currentMode(), decision: 'waiting', reason: 'could not see which app the person is in' });
      return errorResult(`Waiting: it could not be seen whether ${args.app} is the window the person is working in, so nothing was done.\n\nCall it again in a while.`);
    }
    if (maal?.active) {
      const t0 = TOOL_BY_NAME.get(name);
      const grund0 = `background mode: the named app is still the one the person is using right now (waited ${ventSek()} s)`;
      record({ tool: name, tier: t0?.tier, args: scrubArgs(args), mode: currentMode(),
               target: maal.bundleId, decision: 'waiting', reason: grund0 });
      return errorResult(
        `Waiting: ${maal.name || args.app} is still the window the person is working in right now after ${ventSek()} seconds, ` +
        `so delivering into its queue would put this straight under their hands. Nothing was done.\n\n` +
        `Call it again in a while, target a different app, or tell the person in the chat what you are waiting for.`
      );
    }
  }

  // ⛔ SIKKERHEDSKONSULENTEN, runde 2 (22/9), Important: `set_value`, `press`
  //    og `menu` UDEN `app` rammer det forreste program - og i baggrunds-
  //    tilstand er det forreste program det mennesket bruger. Porten ovenfor
  //    kraevede `app`, saa de gik udenom; og et ja givet i menulinjen kunne
  //    lande i et andet program end det der blev vist, hvis han skiftede
  //    imens. Uden et navngivet program ved vi ikke hvor det lander FOER det
  //    lander. Saa det sker ikke.
  if (baggrund() && ROERER_I_PROGRAMMET.has(name) && !KAN_STILLES.has(name) && !args.app) {
    const grund0 = 'background mode: no app named, so it would land in the app the person is using';
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
             decision: 'denied', reason: grund0 });
    noterVentende({ tool: name, describe: liveTekst(name, args), mode: currentMode(), reason: grund0 });
    return errorResult(`Refused: ${name} without \`app\` acts on the app the person is using right now. Name the app, and it acts on that app's window behind theirs instead.`);
  }

  if (baggrund() && KAN_STILLES.has(name) && !kaldErStille(name, args)) {
    const t = TOOL_BY_NAME.get(name);
    // 1/10 (Astra): de tre launch-afvisninger i loggen sagde «no app named», men alle
    // havde et program - de manglede `background: true`. Grunden siger nu det rigtige.
    const grund = name === 'computer_launch'
      ? 'background mode: started without background: true, so it would bring the app to the front'
      : 'background mode: no app named, so it would go to the global input stream';
    record({ tool: name, tier: t?.tier, args: scrubArgs(args), mode: currentMode(),
             decision: 'denied', reason: grund });
    // ⛔ FANGET AF HUSETS EGEN VAGT (paastand 33), samme time som porten blev
    //    skrevet: afvisningen stod i loggen men IKKE i koeen. `computer_pending`
    //    er den ene vej en afvisning naar et menneske der ikke laeser
    //    samtalen. En afvisning der kun findes i loggen, er en afvisning
    //    ingen opdager.
    noterVentende({ tool: name, describe: liveTekst(name, args), mode: currentMode(), reason: grund });
    return errorResult(
      `Refused: ${name} without \`${MANGLER_FOR_STILLE[name]}\` takes the screen, ` +
      `so the person would see it happen.\n\n` +
      `Set \`${MANGLER_FOR_STILLE[name]}\` and call it again. ` +
      `The event then goes into that app's own queue: the pointer stays where ` +
      `the person left it, this call pulls nothing to the front, and it works on a window ` +
      `behind the one they are in.\n` +
      `Use computer_apps or computer_windows if you are unsure of the name.`
    );
  }

  if (baggrund() && tagerSkaermen(name, args)) {
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
             decision: 'denied', reason: 'background mode: this tool takes the screen' });
    noterVentende({ tool: name, describe: liveTekst(name, args), mode: currentMode(),
                    reason: 'background mode: this tool takes the screen' });
    return errorResult(
      `Refused: this server is running in background mode (CMCP_BACKGROUND), and ${name} would take over the screen.\n\n` +
      `The action was: ${describe(name, args)}\n` +
      `In background mode the server never moves the pointer, sends a key press, ` +
      `brings an app forward, switches desktop, or raises a dialog of its own.\n` +
      `If this step genuinely needs the screen, ask the person to lend it to you with ` +
      (nyligtTagetTilbage()
        ? `computer_request_screen - but ${tagetTilbageTekst()} less than two minutes ago. ${TILBAGE_STOP}\n`
        : skaermUdenSpoergsmaal() && !tagetTilbageVed
        ? `computer_request_screen - this server borrows it without a question (CMCP_SCREEN_ASK=0), for a few minutes.\n`
        : `computer_request_screen - they approve it in the box in the corner of their screen (or the menu bar), for a few minutes.\n`) +
      `Otherwise use the quiet route: computer_find to locate the element, then ` +
      `computer_press or computer_set_value - they act on a window behind another ` +
      `one and leave the pointer where the person put it.`
    );
  }

  // ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9: her stod `tool.tier`, ikke
  //    `effektivTier`. Et usloeret skaermbillede er loeftet til skrivende
  //    netop fordi det er en anden slags handling - men sloejfe-vaernet saa
  //    stadig en laesning og taalte ikke med. Femti usloerede billeder i traek
  //    var dermed gratis.
  const sloejfe = sloejfeTjek(name, args, effektivTier);
  if (sloejfe) {
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
             decision: 'denied', reason: 'loop', repeats: sloejfe });
    return errorResult(
      `Refused: the same action has now been tried ${sloejfe} times in under a minute - counted across every agent on this machine, not just this chat.\n\n` +
      `The action was: ${describe(name, args)}\n` +
      `That usually means something else is in the way - a cookie banner, a dialog, ` +
      `a window that does not have focus - not that the click needs repeating.\n` +
      `Take a screenshot and look, or locate the element with computer_find, ` +
      `before trying again.`
    );
  }

  // ⛔ SENDE-PORTEN (29/9): en afsendelse i en beskedapp spoerger HVER gang,
  //    med modtager og tekst laest fra skaermen af serveren.
  // ⛔ 7/10 (panel R8, punkt J): i readonly afviser `decide` alle skrivende kald.
  //    Sende-porten koerte alligevel FOER - laeste samtalen paa skaermen og afviste
  //    med SIN grund, saa loggen sagde «Send control could not be tied» om et kald
  //    der var afvist af readonly. Readonly afgoeres nu foerst: ingen `samtale`- eller
  //    toerkoersels-opslag for et kald der alligevel ikke maa ske.
  const kunLaes = currentMode() === 'readonly';
  // Punkt I: et tryk hvis maal ikke kan vises, afvises her - foer sende-porten og
  // foer noget spoergsmaal (se trykForhaand).
  let trykDom = null;
  if (name === 'computer_press' && effektivTier !== TIER.READ && !kunLaes) {
    trykDom = await trykForhaand(args);
    // ⛔ R28 R4 (fund 6, maalt i 0.2.2): et tryk paa en rullemenu bagved aabner menuen paa menneskets
    //    skaerm, og den bliver staaende og fanger mus og tastatur, til de selv lukker den.
    if (!trykDom.afvis && menuVagt() && MENU_ROLLER.has(trykDom.rolle)) {
      trykDom = { afvis: `Refused: pressing this ${trykDom.rolle} opens a menu, and a menu from an app behind is drawn on the person's screen and holds their mouse and keyboard until they close it. Nothing was pressed. To choose in a pop-up, use computer_set_value on it with the item's name - it opens the menu for a moment only while the person is not using the keyboard or mouse. For any other menu, ask for the screen with computer_request_screen first.`,
                  grund: `press: would open a menu on the person's screen (${trykDom.rolle})` };
    }
    if (trykDom.afvis) {
      record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), target: targetBundleId,
               decision: 'denied', asked: false, reason: trykDom.grund });
      return errorResult(trykDom.afvis);
    }
  }
  // ⛔ R27 (10/10, MAALT): et klik med `app` lander nu i programmet BAG andre vinduer (felt
  //    51/58). Porten slog punktets ejer op paa hele systemet - det oeverste vindue - saa en
  //    «Delete» i et daekket program blev doemt efter det harmloese vindue ovenpaa og klikket
  //    uden at spoerge (bundet-maal 8c). Nu doemmes elementet I maalprogrammet, og leveringen
  //    bindes til det doemte vindue. Ligger punktet ikke i programmets vinduer, sker intet.
  let appKlik = null;
  if (name === 'computer_click' && args.app && targetBundleId && !kunLaes && effektivTier !== TIER.READ
      && Number.isFinite(args.x) && Number.isFinite(args.y)) {
    try { appKlik = await callHelper(['at', '--app', appVaerdi(args, targetBundleId), '--x', String(args.x), '--y', String(args.y)], { timeout: 8000 }); }
    catch { appKlik = null; }
    if (!appKlik?.found || !Number.isInteger(appKlik.window_number)) {
      // R29 (Opus): «tvetydigt» eller «kunne ikke laeses» er ikke «uden for vinduet» - samme punkt giver
      // samme afvisning, saa agenten skal have grunden og en anden vej (elementets egen handling).
      const inde = appKlik?.why && !/not inside any window/.test(appKlik.why);
      record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), target: targetBundleId,
               decision: 'denied', asked: false, reason: inde ? `click: ${appKlik.why}` : 'click: the point is not inside a window of that app' });
      return errorResult(inde
        ? `Refused: ${appKlik.why}. Nothing was done, and nobody was asked. Clicking the same point again gives the same answer - find the element with computer_find in ${args.app} and use computer_press on it instead.`
        : `Refused: that point is not inside a window of ${args.app}, so the click would land nowhere it was judged. Nothing was done, and nobody was asked. Locate the element with computer_find in that app and use its centre.`);
    }
    // ⛔ R4 5/11 (Astra): et klik i en adgangskode-side inde i en browser (hjaelperens `at` siger password_page)
    //    behandles som et adgangskode-program: intet klikkes, og personen skal goere det selv.
    if (appKlik.password_page) {
      record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), target: targetBundleId,
               decision: 'denied', asked: false, reason: 'click: the point is inside a password manager page' });
      return errorResult(`Refused: that point is inside a password manager page in ${args.app} (${appKlik.note || 'a password page'}). `
        + `Like password manager apps, it is never clicked by an agent. Nothing was done; ask the person to do this step with computer_ask_user.`);
    }
    // ⛔ 10/10 (MAALT): et hoejreklik eller et klik paa en rullemenu i et program BAGVED aabner
    //    menuen paa menneskets skaerm (menulaget 101), og en aaben menu fanger mus og tastatur.
    //    Hjaelperen svarede took_screen:false. Uden skaermlaan sendes saadan et klik ikke.
    if (baggrund() && !laanAktivt() && (String(args.button || 'left') !== 'left' || MENU_ROLLER.has(appKlik.role))) {
      record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), target: targetBundleId,
               decision: 'denied', asked: false, reason: `click: would open a menu on the person's screen (${String(args.button || 'left')}, ${appKlik.role})` });
      return errorResult(`Refused: ${String(args.button || 'left') !== 'left' ? 'a right or middle click' : `a click on this ${appKlik.role}`} opens a menu, and a menu from an app behind is drawn on the person's screen and holds their mouse and keyboard until it closes. Nothing was sent. To choose in a pop-up, use computer_set_value on it with the item's name - it opens the menu for a moment only while the person is not using the keyboard or mouse. For any other menu, ask for the screen with computer_request_screen first.`);
    }
    args[KLIK_VINDUE] = appKlik.window_number;
  }
  // ⛔ R10 (Astra R8-R10, MAALT): et ja til et BLINDT klik i en adgangskode-side kunne ikke bindes til siden - pid, ramme og
  //    note overlever en navigation eller et nyt element paa samme plads, og hjaelperen udleverer (med vilje) intet om siden.
  //    Saa et klik uden app i en adgangskode-side - genkendt eller ikke udelukket - afvises nu, som et klik MED app: ingen
  //    spoerges, intet klikkes, og personen tager trinnet selv. Doemt paa ét opslag (ejeren), i alle browsere.
  if ((name === 'computer_click' || name === 'computer_drag') && !args.app && koordinatVaultPunkt) {
    const koordinatOpslag = koordinatVaultPunkt;
    const kendt = /^The point is inside a password manager page;/.test(String(koordinatOpslag.note || ''));
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), target: targetBundleId,
             decision: 'denied', asked: false, reason: `click: the point is inside ${kendt ? 'a password manager page' : 'a page that could not be ruled out as one'}` });
    return errorResult(`Refused: ${name === 'computer_drag' ? 'a point of that drag' : 'that point'} is inside ${kendt ? 'a password manager page' : 'a page that could not be ruled out as a password manager page'} (${koordinatOpslag.app || targetBundleId || 'a browser'}). `
      + `Like password manager apps, it is never clicked by an agent. Nothing was done, and nobody was asked; ask the person to do this step with computer_ask_user.`);
  }
  // ⛔ R12 (Astra, MAALT): samtykkets maal er det FARLIGSTE program under begge ender (fx Terminal), men det er STARTPUNKTET,
  //    der klikkes paa. Et traek fra en Chrome-Send til Terminal fik derfor ingen sende-dom. Nu doemmer sende-dommen (og dens
  //    genmaaling) altid startpunktets ejer; samtykket gaelder stadig det farligste program.
  const sendeBid = (KLIK_LIG(name) && !args.app && koordinatOpslag?.bundleId) ? koordinatOpslag.bundleId : targetBundleId;
  const sende = (effektivTier === TIER.READ || kunLaes) ? null : await sendeDom(name, args, sendeBid, appKlik, koordinatOpslag);
  if (sende?.afvis) {
    record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(), target: targetBundleId,
             decision: 'denied', asked: false, reason: `send port: ${sende.afvis}` });
    return errorResult(`Refused: ${sende.afvis}\n\nNothing was typed.`);
  }

  const menuFarlig = name === 'computer_menu' && effektivTier !== TIER.READ
    && (menuSerFarlig(args.path) || await menuGenvejErFarlig(appArg(args), args.path));
  // Elementet under (start)punktet, som knap-dommen og samtykket gaelder (med app: maalprogrammets eget opslag).
  const knapEl = KLIK_LIG(name) ? (appKlik || koordinatOpslag || null) : null;
  const knapFarlig = effektivTier !== TIER.READ && !kunLaes && (
    name === 'computer_press' ? !!trykDom?.farlig
    : KLIK_LIG(name) ? await knapErFarlig(name, args, appKlik, koordinatOpslag) : false);

  // R47 (Astra): hvilket sessionssamtykke fandtes FOER dette kalds spoergsmaal - saa et stoppet kalds sene ja kun
  // tager det tilbage, DET selv gav, og ikke et nyere ja mennesket har givet et andet kald imens.
  const sessionFoer = { global: isSessionGranted(), programmer: new Set(sessionsProgrammer()) };
  const verdict = name === 'computer_ask_user'
    ? (currentMode() === 'readonly'
        ? { allow: false, asked: false,
            reason: 'read-only mode: computer_ask_user is a write tool' }
        : { allow: true, asked: true, reason: 'the tool does the asking itself' })
    : await decide({
        // ⛔ B5 (sikkerhedsgennemgang 24/9): her stod `liveTekst`, der skaerer
        //    menustien og knappens navn vaek - med vilje, for STATUSBOKSEN og KOEEN
        //    maa ikke vise mere end loggen. Men samtykket er en anden flade: det er
        //    den ene tekst mennesket skal LAESE for at sige ja. Dialogen for et farligt
        //    menupunkt sagde «read the path above, that is the part that is certain» -
        //    og der stod ingen sti. Man godkendte i blinde.
        //    `describe` viser stien og knappen, og laekker IKKE skrevet tekst
        //    («Type 11 characters»). Status og koe beholder den korte tekst.
        tier: effektivTier, targetBundleId,
        // R14 (Opus R13 N4, MAALT): doemmes sendingen paa startpunktets program, mens spoergsmaalet gaelder et andet (fx et traek
        //    fra en Send til 1Password), skal personen se BEGGE - ellers stod 1Password ingen steder i spoergsmaalet.
        describe: sende?.describe ? (sendeBid && targetBundleId && sendeBid !== targetBundleId ? `${sende.describe} It also reaches ${targetBundleId}.` : sende.describe)
          // Foer npm (Opus R13 N15, MAALT): et farligt klik sagde kun «Click on screen at 10, 10» - personen saa ikke HVILKEN knap.
          : (knapFarlig && knapEl ? `${describe(name, args)} - on ${knapNavn(knapEl)} in ${knapEl.app || knapEl.bundleId || 'an unknown app'}` : describe(name, args)),
        ikon: { session: SESSION, client: server.getClientVersion?.()?.name || process.env.CMCP_CLIENT || null },
        aldrigViaIkonet: usloeretBillede,
        // Et menupunkt der ser ud til at slette noget, spoerger hver gang -
        // ogsaa i allow, som et farligt program.
        // At lukke et vindue kan tabe ugemt arbejde. Flytte og aendre kan ikke.
        // At starte et program kan intet tabe. At afslutte det kan. De to deler
        // derfor ikke port, selv om de ligner hinanden.
        alwaysAsk: menuFarlig || knapFarlig
                || (name === 'computer_key' && tastSerFarlig(args.combo))
               || (name === 'computer_window' && args.button === 'close')
               || name === 'computer_quit'
               // Et Space-skift flytter det mennesket KIGGER paa. Det er ikke
               // en handling i et program; det er en handling paa personen.
               // Samme regel som at afslutte et program: spoerg hver gang.
               || name === 'computer_space'
               || usloeretBillede
               || optagStart
               || !!sende,
        hvorfor: sende ? 'A message to a real person cannot be taken back. This yes covers this one message only.'
                       : hvorforSpoerg(name, args, { usloeretBillede, optagStart })
      });

  // R48 (Opus): tilbagekaldelsen ligger LIGE efter decide - foer logvagten nedenfor, som ellers kunne returnere
  //    og lade et stoppet kalds sene ja beholde sit samtykke.
  // R46 (Astra B, MAALT): et ja i en dialog der kom EFTER stoppet, maa ikke efterlade sessionssamtykke
  // (policy.js saetter det; den roeres ikke) - det tages tilbage her, og handlingen stoppes af sidste kontrol.
  // Kun naar DETTE kalds eget spoergsmaal fik et ja (verdict.asked + allow): et sent nej, eller et ja fra en
  // tidligere session, roerer intet. policy.js kan kun glemme ALLE programmer (den aendres ikke) - kendt graense:
  // gav mennesket imens et andet kald et ja (program-, globalt eller et-gangs-), spoerges der én gang for meget.
  if (kaldStoppet() && verdict.allow && verdict.asked) {
    if (!sessionFoer.global && isSessionGranted()) resetSession();
    if (sessionsProgrammer().some(p => !sessionFoer.programmer.has(p))) glemSessionsProgrammer();
  }

  record({
    tool: name, tier: tool.tier, args: scrubArgs(args),
    target: targetBundleId, mode: currentMode(),
    // ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9. CMCP_OSASCRIPT giver ingen ny magt -
    //    den der kan saette den, kan ogsaa saette CMCP_MODE=allow - men de to
    //    LYVER ikke ens. `allow` skriver aerligt reason=CMCP_MODE=allow,
    //    asked=false. En omdirigeret spoerger der printer "button returned:Yes"
    //    giver asked=true, reason="the person said yes" i en fil hvis hele
    //    formaal er at kunne besvare hvad der skete. Ingen hemmelighed slipper
    //    ud; beviset bliver falsk. Saa staar det i linjen.
    ...(process.env.CMCP_OSASCRIPT && verdict.asker !== 'menubar' ? { asker: 'custom' } : {}),
    ...(verdict.asker === 'menubar' ? { asker: 'menubar', presence: tagMaaling() } : {}),
    decision: verdict.allow ? 'allowed' : (handlingVenterStadig() ? 'waiting' : 'denied'), asked: verdict.asked, reason: verdict.reason
  });

  // ⛔ 24/9 (sikkerhedsgennemgangen): kunne linjen der TILLOD handlingen ikke
  //    skrives, udfoeres den ikke. Laesning koerer videre - den aendrer intet.
  if (verdict.allow && effektivTier !== TIER.READ && !loggenKanSkrives()) {
    return errorResult(`Refused: the audit log at ${AUDIT_PATH} cannot be written, and a write action that is not recorded does not happen. Nothing was sent to the Mac.`);
  }

  // ⛔ Sikkerhedskonsulenten 22/9, runde 2: mens serveren ventede paa mennesket,
  //    kan han have skiftet ind i netop det program. Et ja givet til «et vindue
  //    bag ved» maa ikke lande under hans haender.
  //    ⛔ RETTET samme aften af konsulenten: tjekket laa FOER programlaasen, og
  //    laasen kan vente op til et minut paa en anden agent. I det minut kunne
  //    mennesket naa at skifte ind i programmet, og tjekket var allerede koert.
  //    Nu koeres det INDE i laasen, umiddelbart foer handlingen udfoeres.
  // Punkt D: vent paa at mennesket holder pause (se kaldet foer loglinjen).
  let pauseLinje = null;
  const ventPaaStilhed = async (vedDom) => { try { await ventPaaStilhedIndre(vedDom); } finally { statusVenter(null, pauseLinje); } };
  const ventPaaStilhedIndre = async (vedDom) => {
    const graense = Math.max(1.5, Number(process.env.CMCP_MENNESKE_SEK) || 0);
    // S1b: skridtet venter op til ventSek (var 5 s), afbrydeligt og synligt.
    const slut = Date.now() + Math.min(ventSek() * 1000, restMs());
    pauseLinje = statusVenter(`Waiting for you to pause - ${liveTekst(name, args)}`);
    while (laanAktivt() && laanOejeblik() === vedDom && Date.now() < slut && !kaldAfbrudt()) {
      // ⛔ 7/10 (Astra R10, MAALT 6,7 s): hvert opslag fik hele sin frist paa 2 s - ogsaa
      //    det sidste, der startede lige foer loftet. Nu faar det hoejst resttiden.
      const tilbage = slut - Date.now();
      if (tilbage < 100) return;
      let m = null;
      try { m = await callHelper(['idle'], { timeout: Math.min(2000, tilbage) }); } catch { m = null; }
      const idle = Number(m?.idle);
      if (!(idle >= 0)) return;              // ulaeseligt: den endelige vagt afgoer det (den afviser)
      const sidenEgen = (Date.now() - sidsteEgenHandling) / 1000;
      if (idle >= Math.min(graense, sidenEgen)) return;
      const rest = slut - Date.now();
      if (rest <= 0) return;
      // Hoejst et halvt sekund ad gangen: en pause eller et tilbagetaget laan ses straks.
      await new Promise(r => setTimeout(r, Math.min(Math.max(200, (graense - idle) * 1000 + 100), 500, rest)));
    }
  };
  let stopVenter = false;   // R42: stoppet fordi mennesket er der (eller ukendt) - «Waiting», ikke et afslag
  let stopTilbage = false;  // R2: mennesket tog skaermen tilbage, mens skridtet ventede - et STOP, ikke «call it again»
  const maalErStadigForsvarligt = async () => {
    // (Runde 1, Astra 4: «laanet sluttede mens kaldet ventede» haandhaeves nu af
    //  laanVedDom lige foer handlingen - én vagt for alle skrivende kald.)
    // ⛔ Sikkerhedsgennemgangen runde 2 (24/9): punktets ejer blev slaaet op
    //    FOER porten, foer spoergsmaalet og foer programlaasen - som kan vente
    //    et minut. Kom et andet vindue frem imens, landede klikket dér uden ny
    //    vurdering. Nu maales det igen, lige foer handlingen. Svarer opslaget
    //    ikke, eller ligger noget andet der, sker intet.
    // ⛔ Runde 3 (begge konsulenter): genmaalingen sprang over naar ejeren var
    //    UKENDT ved vurderingen - saa et ja til «vi ved ikke hvor det lander»
    //    klikkede uden at nogen bekraeftede hvad der nu laa under punktet.
    //    Nu maales der altid; var foer-maengden ukendt, skal nu-maengden vaere
    //    kendt og fri for adgangskode-programmer og terminaler.
    let nuKoordinat = null;
    if (koordinatPunkter) {
      const nu = [];
      for (const [x, y] of koordinatPunkter) {
        const vedMarkoer = x === 'markoer';
        if (!vedMarkoer && (typeof x !== 'number' || typeof y !== 'number')) continue;
        let e = null;
        try { e = await callHelper(vedMarkoer ? ['at', '--pointer'] : ['at', '--x', String(x), '--y', String(y)], { timeout: 8000 }); } catch {}
        if (!(e?.found && e.bundleId)) return 'the window under that point could not be confirmed just before acting';
        if (koordinatOpslag && !vedMarkoer && nuKoordinat === null) nuKoordinat = e;
        if (name === 'computer_drag' && !vedMarkoer && e.password_page === true) {
          return 'a point of that drag is now inside a password manager page, or one that could not be ruled out, which an agent never acts in - ask the person to do this step with computer_ask_user';
        }
        for (const b of [e.bundleId, ...(Array.isArray(e.under) ? e.under : [])]) if (typeof b === 'string' && b && !nu.includes(b)) nu.push(b);
      }
      const somMaengde = (a) => [...new Set(a)].sort().join('|');
      if (!koordinatEjereFoer) {
        // 7/10 (punkt I): naas ikke laengere - et ukendt ejer-opslag afvises foer
        // spoergsmaalet (se KOORDINAT_VAERKTOEJ-blokken). Staar som forsvar i dybden,
        // hvis den tidlige afvisning nogensinde fjernes. Ingen proeve naar grenen nu:
        // klik-ejer 9a/9b standser ved den tidlige afvisning (mutant I1 viser at uden
        // den naar et klik igennem efter et ja - Astra R10).
        const farlig = nu.find(b => ALWAYS_ASK_APPS.has(b) || SPOERG_PR_SESSION.has(b));
        if (farlig) return `the window under that point was unknown when it was approved, and it is now ${farlig}`;
      } else if (somMaengde(nu) !== somMaengde(koordinatEjereFoer)) {
        return `the window under that point changed while the agent waited (was ${koordinatEjereFoer.join(', ')}, now ${nu.join(', ')})`;
      }
      // R12 (Astra, MAALT): ejerne blev sammenlignet som en MAENGDE - byttede start og slut plads, passerede det, og startpunktet
      //    var nu en Send. Startpunktets ejer skal vaere den samme som ved dommen.
      if (koordinatOpslag && nuKoordinat && nuKoordinat.bundleId !== koordinatOpslag.bundleId) {
        return `the app under the start point changed while the agent waited (was ${koordinatOpslag.bundleId}, now ${nuKoordinat.bundleId})`;
      }
      // R9d/R10: et punkt der er blevet en adgangskode-side, mens der blev ventet, klikkes aldrig paa et ja til noget andet.
      if (koordinatOpslag && nuKoordinat?.password_page) {
        return 'the point is now inside a password manager page, or one that could not be ruled out, which is never clicked by an agent - ask the person to do this step with computer_ask_user';
      }
    }
    // ⛔ ASTRA 25/9 (Critical): tastatur-input UDEN app lander i det program
    //    der er forrest NAAR det sendes - men blev vurderet paa det der var
    //    forrest ved vurderingen. Skiftede mennesket til Passwords eller en
    //    terminal mens kaldet ventede (dialog, programlaas), fik den nye
    //    modtager input uden godkendelse, og loggen navngav det gamle program.
    if (!args.app && GLOBALT_INPUT.has(name)) {
      const nu = await frontmostBundleId();
      if (!nu || nu !== targetBundleId) {
        return `the app in front changed while the agent waited (was ${targetBundleId || 'unknown'}, now ${nu || 'unknown'}), so the keystrokes would land somewhere that was not approved`;
      }
    }
    // ⛔ Genkontrol under laasen (dommen 28/9, Astras krav): mellem ja'et og
    //    handlingen kan feltet eller samtalen have skiftet. Det mennesket
    //    godkendte skal vaere det der sendes - ellers sendes intet.
    // ⛔ Runde 1 (Astra 2): genkontrollen koerte kun naar den foerste dom var «send»
    //    - et klik der pegede paa Attach ved dommen og paa Send under laasen, gik
    //    igennem. Nu doemmes der ALTID igen hvor noget kan sende, og dommen skal
    //    vaere den samme: hvem, hvad og om det sender.
    // ⛔ R6 (Astra, MAALT i hukommelsen): adgangskode-genkontrollen laa INDE i beskedSlags - serverens browserliste er
    //    kortere end hjaelperens (Chrome Beta, Chrome for Testing, Firefox Nightly gik uden genkontrol). Nu for ALLE
    //    app-klik: skiftede punktet til en adgangskode-side, mens der blev ventet, klikkes der ikke.
    let nuKlik = null;
    if (appKlik && name === 'computer_click') {
      try { nuKlik = await callHelper(['at', '--app', appVaerdi(args, targetBundleId), '--x', String(args.x), '--y', String(args.y)], { timeout: 8000 }); } catch {}
      if (!nuKlik?.found) return 'what is under that point could not be checked again just before the click';
      // R8 (Opus O6): kun en GENKENDT side kaldes en adgangskode-side; en der ikke kunne afgoeres, siges som det den er.
      if (nuKlik.password_page) return /^The point is inside a password manager page;/.test(String(nuKlik.note || ''))
        ? 'the point is now inside a password manager page, which is never clicked by an agent - ask the person to do this step with computer_ask_user'
        : 'what is under that point could no longer be ruled out as a password manager page, so it is not clicked by an agent - ask the person to do this step with computer_ask_user';
    }
    let igenKlik = null;
    if (beskedSlags(sendeBid)) {
      // R27: et klik med `app` genmaales I maalprogrammet, ligesom det blev doemt.
      if (appKlik) {
        try { igenKlik = await callHelper(['at', '--app', appVaerdi(args, targetBundleId), '--x', String(args.x), '--y', String(args.y)], { timeout: 8000 }); } catch {}
        if (!igenKlik?.found || igenKlik.window_number !== appKlik.window_number) return 'the window under that point in the app changed while the agent waited';
      }
      const igen = await sendeDom(name, args, sendeBid, igenKlik, nuKoordinat);
      if (JSON.stringify(igen ?? null) !== JSON.stringify(sende ?? null)) {
        return 'what would be sent changed after the person approved it - who it goes to or what it says - so it was not sent';
      }
    }
    // R13 (Astra R12, MAALT): farlig-knap-dommen blev kun taget foer ventetiden. Var punktet «OK» ved dommen (intet
    //    spoergsmaal, eller et ja til et almindeligt klik) og «Delete» under laasen, blev der klikket. Nu doemmes knappen
    //    igen paa det GENMAALTE punkt (intet nyt opslag): er den blevet farlig, klikkes der ikke.
    // R14 (Astra R13-3, MAALT): med app i en browser slaas punktet op TO gange under laasen (adgangskode- og sende-genkontrollen);
    //    dommen brugte det foerste, saa [OK, OK, Delete] klikkede. Nu doemmes HVERT genmaalt opslag - er et af dem farligt, klikkes der ikke.
    // Foer npm (Opus R13 N15, MAALT): et ja til «Delete» klikkede paa «Erase all», naar knappen skiftede under laasen. Var knappen
    //    farlig og godkendt, skal den samme knap (navn og rolle) staa der i HVERT genmaalt opslag - ellers klikkes der ikke.
    if (KLIK_LIG(name) && knapFarlig && knapEl && effektivTier !== TIER.READ && !kunLaes) {
      const igenPunkter = appKlik ? [nuKlik, igenKlik].filter(Boolean) : (!args.app && nuKoordinat ? [nuKoordinat] : []);
      const id = (e) => JSON.stringify([e?.title || '', e?.description || '', e?.role || '', forfader(e)?.role || '', forfader(e)?.title || '', forfader(e)?.description || '']);
      const skiftet = igenPunkter.find(e => id(e) !== id(knapEl));
      if (skiftet) return `the button under that point changed after the person approved it (was ${knapNavn(knapEl)}, now ${knapNavn(skiftet)}), so nothing was done`;
    }
    if (KLIK_LIG(name) && !knapFarlig && effektivTier !== TIER.READ && !kunLaes) {
      const igenPunkter = appKlik ? [nuKlik, igenKlik].filter(Boolean) : (!args.app && nuKoordinat ? [nuKoordinat] : []);
      let blevFarlig = false;
      for (const igenPunkt of igenPunkter) if (await knapErFarlig(name, args, igenPunkt)) { blevFarlig = true; break; }
      if (blevFarlig) {
        return 'what is under that point changed while the agent waited into something that looks like it deletes, clears, discards, replaces, closes, quits or signs out (or a button whose name can no longer be read) - that is not what was approved, so nothing was done';
      }
    }
    // ⛔ B5 (29/9, panelet): med laant skaerm TAGER agenten ikke skaermen fra et
    //    menneske der bruger den. Input efter vores egen sidste handling er et
    //    menneske (vores egne tastetryk taeller ikke) - saa venter agenten.
    // ⛔ Runde 1 (Astra 5, Fable F2): gaelder ALLE skrivende kald under laanet -
    //    ogsaa de stille med `app`, der ellers kunne skrive i det felt mennesket
    //    sidder i. Og: vores egen sidste haendelse ligger FOER sidsteEgenHandling
    //    (hjaelperen maaler 120 ms efter), saa alt input nyere end den er ikke vores.
    if (laanAktivt()) {
      let m = null;
      try { m = await callHelper(['idle'], { timeout: 5000 }); } catch { m = null; }
      const idle = Number(m?.idle);
      if (!(idle >= 0)) return 'whether the person is using the machine could not be read just before acting';
      const sidenEgen = (Date.now() - sidsteEgenHandling) / 1000;
      // Hvor nyligt input taeller som «mennesket er her» (standard 1,5 s).
      // Kan kun HAEVES (runde 5, Fable 2): en knap der kan slaa menneske-vagten fra, er ingen vagt.
      const graense = Math.max(1.5, Number(process.env.CMCP_MENNESKE_SEK) || 0);
      if (idle < Math.min(graense, sidenEgen)) {
        stopVenter = true;
        return `the person kept using the keyboard or mouse (waited up to ${ventSek()} seconds), and the screen is theirs while they do. Nothing was done; call it again when they pause`;
      }
    }
    // ⛔ R42 (Opus, MAALT P1/P2, blokerende): «er det programmet mennesket sidder i» blev kun maalt igen ved
    //    et menulinje-ja. I standardtilstanden var ventetidens sidste opslag den sidste kontrol, efterfulgt af op
    //    til 60 s programlaas. Nu maales det igen for ALLE baggrundskald i et program, lige foer handlingen;
    //    ukendt er ukendt (fejler lukket), og svaret er «Waiting», ikke et afslag.
    if (baggrund() && args.app && ROERER_I_PROGRAMMET.has(name) && (!KAN_STILLES.has(name) || kaldErStille(name, args))) {
      const nu0 = await resolveAppStrict(appArg(args), Math.min(5000, restMs()));
      if (nu0 === undefined) { stopVenter = true; return 'it could not be seen which app the person is in just before acting'; }
      if (nu0?.active && verdict.asker !== 'menubar') { stopVenter = true; return `${nu0.name || args.app} became the window the person is working in again`; }
    }
    if (!(verdict.allow && verdict.asker === 'menubar' && baggrund() && args.app
          && ROERER_I_PROGRAMMET.has(name))) return null;
    // R43 (Astra, MAALT 66 s): ogsaa dette opslag tager af kaldets budget; ukendt er ikke «ok».
    const nu = await resolveAppStrict(appArg(args), Math.min(15000, restMs()));
    if (nu && !nu.active && nu.bundleId === targetBundleId) return null;
    return nu?.active
      ? 'the person approved, but the app became the one they are using while they answered'
      : 'the person approved, but the target changed while they answered';
  };

  if (!verdict.allow) {
    // ⛔ Er den afvist fordi den ville KRAEVE et menneske - og ikke fordi den
    //    er forbudt - hoerer den i koeen. Ellers ved mennesket kun besked hvis
    //    det tilfaeldigvis laeser den rigtige chat.
    // ⛔ Rettet 22/9 (sikkerhedskonsulenten): afgjort af et FELT fra porten,
    //    ikke af et moenster paa grundens ordlyd. Et navn kan ikke baere en regel.
    // R39 (Opus): «venter stadig» er ikke et afslag - ikke i koeen, ikke «try something else».
    // R45 (Opus F): et spoergsmaal trukket tilbage af «Stop all agents now» er ikke et nej, og det hoerer ikke i koeen.
    if (kaldStoppet()) {
      return errorResult(`Stopped: the person pressed «Stop all agents now», so nothing was done.\n\nThe action was: ${describe(name, args)}\n` +
        'Ask them in the chat what they want before you continue.');
    }
    if (handlingVenterStadig()) {
      return errorResult(
        `Waiting: ${verdict.reason.replace(/^background mode: /, '')}\n\n` +
        `The action was: ${describe(name, args)}`
      );
    }
    if (verdict.koe) {
      noterVentende({ tool: name, describe: liveTekst(name, args), mode: currentMode(),
                      reason: verdict.reason });
    }
    return errorResult(
      `Refused: ${verdict.reason}\n\n` +
      `The action was: ${describe(name, args)}\n` +
      `Ask the person to approve it, or suggest another way. Do not simply try the same thing again.`
    );
  }

  try {
    // ⛔ Én agent ad gangen i hvert program (se programlaas.js): to servere
    //    der skrev samtidig i samme program, flettede teksten og tabte tegn.
    let result;
    // ⛔ ASTRA runde 2 (25/9): grenen spurgte `tool.tier` - et usloeret skaermbillede
    //    er et LAESENDE vaerktoej loeftet til skrivende, og det sprang derfor baade
    //    programlaasen og linjen foer handlingen over. Det er den effektive vaegt der taeller.
    if (effektivTier === TIER.READ) {
      result = await runTool(name, args);
    } else {
      let stopgrund = null;
      // R42 (Opus 2d): ventetiden paa menneskets pause holdes UDEN for programlaasen - andre agenter i samme
      // program skal ikke vente paa, at mennesket holder pause. Den endelige kontrol ligger stadig inde i laasen.
      if (laanAktivt()) await ventPaaStilhed(laanVedDom);
      const laast = await medProgramLaas(targetBundleId || '_global', async () => {
        // ⛔ ASTRA 25/9: logvagten tjekkede FOER laasen, som kan vente et minut.
        //    Blev loggen uskrivbar imens, skete handlingen alligevel. Nu skrives
        //    en linje lige foer handlingen; kan den ikke skrives, sker intet.
        // ⛔ 7/10 (panel R8-R9, punkt D): «each step waits while you are using the
        //    keyboard or mouse» var i koden «afvis, kald igen». Nu venter skridtet selv -
        //    hoejst ventSek og kaldets budget (R42), laanet forlaenges ikke, og tages det tilbage, stopper ventetiden.
        //    Ventetiden ligger FOER loglinjen og genmaalingen herunder, saa maal, modtager,
        //    besked, laan og log maales EFTER den - aldrig en kontrol fra foer ventetiden.
        //    Den endelige vagt i maalErStadigForsvarligt afviser stadig, hvis mennesket
        //    stadig er der (eller er kommet igen).
        record({ tool: name, tier: effektivTier, target: targetBundleId, phase: 'executing' });
        if (!loggenKanSkrives()) {
          stopgrund = `the audit log at ${AUDIT_PATH} could not be written just before acting, and an action that is not recorded does not happen`;
          return null;
        }
        // ⛔ ASTRA runde 2: genmaalingen stod FOER loglinjen, og loglinjen kan vente
        //    op til tre sekunder paa sin laas. Nu er genmaalingen det sidste der sker
        //    foer handlingen - intet der kan vente, ligger imellem.
        stopgrund = await maalErStadigForsvarligt();
        if (stopgrund) return null;
        // S1: sidste kontrol - er kaldet afbrudt af klienten, sker intet.
        if (kaldAfbrudt()) {
          stopgrund = kaldStoppet() ? 'the person pressed Stop all agents now before it was done, so nothing was done' : 'the client cancelled this call before it was done, so nothing was done';
          return null;
        }
        // ⛔ R43 (Astra, MAALT 66 s): er kaldets budget brugt (opslag efter laasen kan tage tid), sker intet -
        //    et svar efter klientens frist naar ingen, og en handling bagefter ville ingen se.
        if (restMs() <= 0) {
          stopVenter = true;
          stopgrund = 'this call ran out of time before it could act (the checks just before acting took too long)';
          return null;
        }
        if (laanOejeblik() !== laanVedDom) {
          if (nyligtTagetTilbage()) { stopTilbage = true; stopgrund = `${tagetTilbageTekst()} while this waited, so it was not done`; }
          else stopgrund = 'the screen loan changed while this waited (it began, ended or was taken back), so it was not done - call it again';
          return null;
        }
        // Runde 2 (Astra 5): kun handlinger der POSTER input flytter stemplet - efter et
        // tryk eller en menu (rene tilgaengeligheds-handlinger) er intet input vores.
        // Runde 3 (Astra 5): en skrivning via tilgaengeligheds-laget poster intet input.
        // Stemplet flyttes kun efter en handling der LYKKEDES og faktisk postede input.
        let res;
        try { res = await runTool(name, args); return res; }
        finally { if (res && !res.isError && POSTER_INPUT.has(name) && res.__postedeInput !== false) sidsteEgenHandling = Date.now(); }
      }, Math.min(60_000, Math.max(0, restMs())), kaldAfbrudt);
      if (stopgrund) {
        record({ tool: name, tier: tool.tier, args: scrubArgs(args), mode: currentMode(),
                 target: targetBundleId, decision: stopVenter ? 'waiting' : 'denied', asked: verdict.asked,
                 ...(verdict.asker === 'menubar' ? { asker: 'menubar' } : {}), reason: stopgrund });
        if (kaldStoppet()) return errorResult(`Stopped: ${stopgrund}. Ask them in the chat before you continue.`);
        // R3 (Astra): har mennesket taget skaermen fra agenten, er svaret et stop - uanset hvilken kontrol der afviste foerst.
        if (stopTilbage || nyligtTagetTilbage()) return errorResult(`Refused: ${stopTilbage ? stopgrund : `${tagetTilbageTekst()}, so it was not done`}. Nothing was done. ${TILBAGE_STOP}`);
        // R7 (Opus O7): en adgangskode-side bliver ikke anderledes af et nyt kald - «Call it again» sendte agenten i ring.
        return errorResult(`${stopVenter ? 'Waiting' : 'Refused'}: ${stopgrund}. Nothing was done.${/password manager page/.test(stopgrund) ? '' : ' Call it again.'}`);
      }
      if (!laast.ok) {
        // laast.grund er sat naar laasen fejlede LUKKET paa en infra-fejl (M1);
        // ellers er det ventetiden der udloeb (en anden agent holdt laasen).
        const grund = laast.afbrudt ? (kaldStoppet() ? 'the person pressed Stop all agents now while this waited for another agent, so nothing was done' : 'the client cancelled this call while it waited for another agent, so nothing was done')
          : laast.grund || `another agent is working in ${targetBundleId || 'the foreground app'} right now, and it did not finish within the time this call has`;
        record({ tool: name, outcome: 'refused', reason: grund });
        if (kaldStoppet()) return errorResult(`Stopped: ${grund}. Ask them in the chat before you continue.`);
        // R4 (Astra P2): ogsaa her vinder et «tag tilbage» - aldrig «try again» efter et stop.
        if (nyligtTagetTilbage()) return errorResult(`Refused: ${tagetTilbageTekst()}, so it was not done. Nothing was done. ${TILBAGE_STOP}`);
        return errorResult(`Refused: ${grund}. Nothing was done. Try again shortly.`);
      }
      result = laast.vaerdi;
    }
    // R47 (Opus): et kald stoppet undervejs (fx et usloeret billede) logges som stoppet, ikke som udfoert.
    record({ tool: name, outcome: result?.isError && kaldAfbrudt() ? (kaldStoppet() ? 'stopped' : 'cancelled') : 'ok',
             ...(result?.__effekt ? { effect: result.__effekt } : {}),
             ...(result?.__presence ? { asker: 'menubar', presence: result.__presence } : {}),
             ...(result?.__tookScreen === undefined ? {} : { took_screen: result.__tookScreen }) });
    // Kunne UDFALDET ikke skrives, er handlingen sket og sporet mangler en linje.
    // Det kan ikke goeres om - men det maa ikke vaere tavst.
    if (effektivTier !== TIER.READ && !loggenKanSkrives() && Array.isArray(result?.content)) {
      result.content.push({ type: 'text', text: `Note: this action happened, but its outcome could not be written to the audit log at ${AUDIT_PATH}. Further write actions are refused until the log can be written.` });
    }
    return result;
  } catch (err) {
    // ⛔ MAALT 23/9: en `computer_window`-fejl skrev {outcome:"error"} i loggen
    //    mens vinduet MAALT var flyttet. Fejlede halvdelen, skal den anden
    //    halvdel staa der - ellers lover vi et helt spor og foerer et halvt.
    const halvt = (err instanceof HelperError && Array.isArray(err.extra?.did) && err.extra.did.length)
      ? { partial: err.extra.did } : {};
    // ⛔ Og feltet der siger om skaermen blev taget, maa ikke forsvinde paa
    //    fejl-vejen. Et halvt udfoert kald der TOG skaermen, ville ellers
    //    staa i loggen uden et ord om det - og det er den ene af de to ting
    //    loggen findes for at kunne svare paa.
    const skaerm = (err instanceof HelperError && typeof err.extra?.took_screen === 'boolean')
      ? { took_screen: err.extra.took_screen } : {};
    // ⛔ MAALT 26/9: hjaelperens fejl gentager det modellen skrev («the app '<x>' is
    //    not running»), og beskeden stod ordret i loggen - mens selve `app`-feltet
    //    var sloeret. Gentager beskeden modellens tekst, logges den som fingeraftryk;
    //    fejlkoden staar stadig i klartekst, saa loggen kan laeses.
    const besked = String(err.message);
    const modelTekst = [];
    const saml = (v, d = 0) => { if (d > 6) return; if (typeof v === 'string') { if (v.length >= 3) modelTekst.push(v); }
                                 else if (v && typeof v === 'object') for (const x of Object.values(v)) saml(x, d + 1); };
    saml(args);
    const ekko = modelTekst.some(v => besked.includes(v));
    record({ tool: name, outcome: 'error', error: err.code || 'unknown',
             message: ekko ? fingerprint(besked) : besked.slice(0, 300), ...halvt, ...skaerm });
    if (err instanceof HelperError && err.code === 'missing-accessibility') {
      return errorResult('Accessibility access is missing. System Settings > Privacy & Security > Accessibility - tick the app that runs the MCP server, then restart it. The permission belongs to that app, not to this tool.');
    }
    if (err instanceof HelperError && err.code === 'missing-screen-recording') {
      return errorResult('Screen Recording access is missing. System Settings > Privacy & Security > Screen & System Audio Recording - tick the app that runs the MCP server, then restart it. The permission belongs to that app, not to this tool.');
    }
    // S2: hjaelperen blev stoppet af «Stop all agents now» (samme vej som et laans slut) - sig det, ikke «laanet sluttede».
    if (err instanceof HelperError && err.code === 'screen-taken-back' && kaldStoppet()) {
      return errorResult('Stopped: the person pressed «Stop all agents now» while this ran, so it was stopped part way - part of it may have been done. Ask them in the chat before you continue.');
    }
    // ⛔ Og kandidaterne skal MED. Vaerktoejs-beskrivelsen lover at flere
    //    traeffere er "a refusal, not a guess: narrow the search" - men uden
    //    dem kan modellen ikke praecisere, kun gaette igen. Samme gaelder
    //    det element der blev afvist som sikkert felt: at vide HVILKET, er
    //    forskellen paa at kunne bede mennesket taste og at proeve forfra.
    const ekstra = (err instanceof HelperError && err.extra)
      ? '\n\n' + ekstraTekst(err.extra)
      : '';
    return errorResult(`Error (${err.code || 'unknown'}): ${err.message}${ekstra}`);
  }
}

// ⛔ Live-status til menulinje-ikonet, lagt RUNDT om hele haandteringen.
//    Kaldet har over tyve udgange (afvisninger, fejl, resultater); en status
//    skrevet ved hver af dem ville glemme en. Her kan ingen udgang slippe forbi.
server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
  const navn = request.params.name;
  const a = request.params.arguments || {};
  const klient = server.getClientVersion?.()?.name;
  if (klient) statusKlient(klient);
  // D3 (2/10): raa app-streng videre til foelg-panelets "Show me where"-knap -
  // se status.js' statusHandling for hvorfor den IKKE sloeges op her.
  statusHandling(liveTekst(navn, a), 'running', typeof a.app === 'string' ? a.app : null);
  let svar;
  try {
    // R39: et senere ja bindes til netop dette vaerktoej og disse argumenter (godkend.js iHandling).
    // S1: kaldets afbrydelsessignal foelger med, saa et afbrudt kald aldrig udfoeres senere.
    svar = await iKald(() => iHandling(navn, a, () => haandterKald(request), extra?.signal ?? null));
  } catch (err) {
    statusFaerdig('error');
    throw err;
  }
  const foerste = String(svar?.content?.[0]?.text || '');
  statusFaerdig(!svar?.isError ? 'ok' : /^(Refused|Stopped)/.test(foerste) ? 'refused' : /^Waiting/.test(foerste) ? 'waiting' : 'error');
  return svar;
});

/// Den linje ikonet OG koeen viser.
///
/// ⛔ Konsulenten 22/9: `describe()` skriver modellens soegetekst ordret for
///    tryk og menuer - og `pending.jsonl` gemte den paa disken, mens
///    revisionsloggen fingeraftrykker netop de felter fordi de kan baere en
///    hemmelighed. To filer om samme handling, to forskellige regler.
///    Koeen bruger nu den samme sikre linje som boksen: hvad der skete, og i
///    hvilket program - aldrig hvad modellen ledte efter.
function liveTekst(navn, a) {
  const t = TOOL_BY_NAME.get(navn);
  // Et ukendt vaerktoejsnavn er modellens tekst (Astra 25/9).
  if (!t) return 'unknown tool';
  // ⛔ Sikkerhedskonsulenten 22/9: describe() viser modellens SOEGETEKST for
  //    tryk og menuer ordret. Revisionsloggen fingeraftrykker den; statusen
  //    maa ikke vise mere end loggen.
  if (navn === 'computer_press') return `Press an element${a.app ? ' in ' + a.app : ''}`;
  if (navn === 'computer_menu') return `Choose a menu item${a.app ? ' in ' + a.app : ''}`;
  // Optageren er et LAESE-vaerktoej paa papiret, men dens start er skaermen i minutter.
  // ⛔ Astra 25/9: `record ${a.action}` skrev modellens tekst ordret i statusfilen.
  if (navn === 'computer_record') return a.action === 'start' ? describe(navn, a)
    : (a.action === 'stop' || a.action === 'status') ? `record ${a.action}` : 'record';
  if (t && t.tier !== TIER.READ) return describe(navn, a);
  const kort = navn.replace(/^computer_/, '');
  return a.app ? `${kort} in ${a.app}` : kort;
}

const transport = new StdioServerTransport();
await server.connect(transport);
statusStart({ session: SESSION, client: process.env.CMCP_CLIENT, version: PKG.version });
// ⛔ R3 (Astra P1): et lukkesignal stopper serverens skrivende hjaelpere og VENTER paa dem (SIGKILL efter 2 s, noedslip af et
//    traek), foer serveren gaar. Erstatter baade linjen tidligere i filen og status.js' egen exit(0) (registreret i statusStart) -
//    status.js rydder stadig sin fil i sin 'exit'-lytter. Samme vej, naar klienten er vaek (startVagt).
let lukker = false;
const lukPaent = () => { if (lukker) return; lukker = true; stopOgVent(600).catch(() => {}).finally(() => process.exit(0)); };
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) { process.removeAllListeners(sig); process.on(sig, lukPaent); }
// R4 (Opus, MAALT mod SDK 1.32.1): klienten lukker ved at slutte stdin, venter 2 s, sender SIGTERM og 2 s efter SIGKILL. Serveren
//    begynder at lukke allerede ved stdin's slut - saa har den hele vinduet til at stoppe sine hjaelpere.
process.stdin.on('end', lukPaent);
// Doer chatten, doer serveren med. Stdin lukker normalt foerst - men en klient
// der bliver draebt, lukker ingenting, og serveren staar tilbage med
// tilgaengeligheds-rettigheder og taeller med i «hvor mange agenter koerer».
startVagt();
const ikon = startIkon(join(dirname(fileURLToPath(import.meta.url)), 'vendor'));
if (tilstandAdvarsel()) process.stderr.write(`[computer-mcp] ${tilstandAdvarsel()}\n`);
if (BUDGET_ADVARSEL) process.stderr.write(`[computer-mcp] ${BUDGET_ADVARSEL}\n`);
process.stderr.write(
  `[computer-mcp ${PKG.version}]${process.env.CMCP_OSASCRIPT ? ' asker=CUSTOM' : ''} mode=${currentMode()} background=${baggrund() ? 'on' : 'OFF - this server may take the screen'} helper=${helperPath() || 'MISSING'} log=${AUDIT_PATH} status-icon=${ikon}\n`
);
