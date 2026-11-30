// Knapper og menupunkter der kasserer, erstatter eller toemmer, spoerger - ogsaa paa dansk og tysk.
//
// ⛔ HVORFOR DEN FINDES (review-team 19/11-2026, F2.2, MAALT mod policy.js@12a997f)
//    `menuSerFarlig` var falsk for «Discard All Changes», «Discard All 3 Files», «Forkast
//    ændringer», «Kassér», «Empty Bin», «Move to Bin», «Papierkorb entleeren», «Replace»,
//    «Erstat», «Revert» og «Wipe». For KNAPPER (computer_press/computer_click) er ordene
//    det eneste porten har - der er ingen genvej at falde tilbage paa. Scenariet: VS Code
//    er godkendt for sessionen, agenten trykker «Discard All Changes» og derefter «Discard
//    All N Files» - ucommittet arbejde er vaek, og ingen blev spurgt.
//
//    Asymmetrien er den samme som for menuerne (policy.js): en falsk positiv koster ét
//    spoergsmaal, en falsk negativ kan koste arbejde. Derfor spoerger ogsaa «Replace All»
//    i en soegelinje og «Don't Save» i en gem-dialog.
// Kun porten kaldes - intet startes, intet trykkes.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const fails = [];
const check = (l, c, d = '') => { console.log(`${c ? 'OK  ' : 'DUMP'} ${l}${d ? ' - ' + d : ''}`); if (!c) fails.push(l); };
const { menuSerFarlig } = await import(join(ROOT, 'mcp-server', 'policy.js'));

// 1. Review-teamets elleve navne, ordret.
const review = ['Discard All Changes', 'Discard All 3 Files', 'Forkast ændringer', 'Kassér', 'Empty Bin',
                'Move to Bin', 'Papierkorb entleeren', 'Replace', 'Erstat', 'Revert', 'Wipe'];
const r1 = review.filter(n => !menuSerFarlig(n));
check('1 review-teamets elleve navne spoerger', r1.length === 0, r1.length ? `slap igennem: ${r1.join(' | ')}` : `${review.length}/${review.length}`);

// 2. Flere sprog og former af samme handlinger.
// ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F9 R1, MAALT): «Empty» alene stod ikke her. Revieweren fjernede 'empty' fra
//    listen, og proeven forblev groen - «Empty Bin» fanges ogsaa af «bin». Bekraeftelsesboksen kan hedde bare «Empty».
const engelsk = ['Discard Changes', 'Discard…', 'Revert to Saved', 'Revert File', 'Replace All', 'Overwrite',
                 'Purge', 'Destroy', "Don't Save", 'Don’t Save', 'DISCARD', 'Empty'];
const dansk = ['Forkast', 'Kasser', 'Erstat alle', 'Overskriv', 'Tøm', 'Gem ikke', 'KASSÉR'];
const tysk = ['Änderungen verwerfen', 'Verwerfen', 'Löschen', 'In den Papierkorb legen', 'Entfernen', 'Leeren',
              'Ersetzen', 'Alle ersetzen', 'Überschreiben', 'Zurücksetzen', 'Beenden', 'Abmelden',
              'Deinstallieren', 'Nicht sichern', 'Nicht speichern', 'Schließen'];
for (const [sprog, liste] of [['2a engelsk', engelsk], ['2b dansk', dansk], ['2c tysk', tysk]]) {
  const slap = liste.filter(n => !menuSerFarlig(n));
  check(`${sprog}: alle spoerger`, slap.length === 0, slap.length ? `slap igennem: ${slap.join(' | ')}` : `${liste.length}/${liste.length}`);
}

// 3. Accenter og store/smaa bogstaver er ligegyldige - men graensen er et helt ord.
check('3a «kassér», «KASSER» og «Kassér» er det samme ord', ['kassér', 'KASSER', 'Kassér'].every(menuSerFarlig));
check('3b «loschen» uden omlyd fanges ogsaa', menuSerFarlig('Loschen'));

// 4. Naer-ved-ord der IKKE maa spoerge: samme bogstaver, andet ord.
const harmloese = ['Reverse', 'Replay', 'Binder', 'Cabinet', 'Combine', 'Wiper settings', 'Erstatning', 'Kasserolle',
                   'Discography', 'Leerzeichen', 'Tømrer', 'Gem', 'Gem som…', 'Save', 'Sichern', 'Ersatzteil',
                   'Destroyer (film)', 'Overview', 'Emptyset',
                   // og de harmloese stier, claims.mjs paastand 11b allerede vogter
                   'Arkiv > Udskriv…', 'Rediger > Kopiér', 'Vis > Zoom ind', 'Bogmærker > Vis alle bogmærker',
                   'Indsæt > Slutnote', 'Historik > Genåbn lukkede faner'];
const larm = harmloese.filter(menuSerFarlig);
check('4 naer-ved-ord og harmloese stier gaar fri', larm.length === 0, larm.length ? `spoerger fejlagtigt: ${larm.join(' | ')}` : `${harmloese.length}/${harmloese.length}`);

// 5. Det gamle gulv staar: menulistens ord og lukke-ordene virker som foer.
const gamle = ['Chrome > Slet browserdata…', 'Finder > Tøm papirkurv', 'History > Clear browsing data',
               'Skak > Slut Skak', 'Arkiv > Luk', 'Delete', 'Erase'];
const tabt = gamle.filter(n => !menuSerFarlig(n));
check('5 de ord der spurgte foer, spoerger stadig', tabt.length === 0, tabt.join(' | ') || `${gamle.length}/${gamle.length}`);

// 6. ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F1, MAALT): macOS' EGNE knapper paa dansk og tysk.
//    README lover dansk og tysk, men «Annuller ændringer» (Discard Changes), «Vend tilbage» og «Letzte Version»
//    (knappen Revert) og «Tilbage til» (menuen Revert To) slap igennem. Ordene er AppKits egne, laest 20/11-2026
//    paa macOS 26.4.1 i /System/Library/Frameworks/AppKit.framework/Resources/Document.loctable og
//    MenuCommands.loctable (plutil -convert json). Én raekke pr. frase, saa hver af dem kan blive roed for sig.
const APPKIT = {
  // engelsk noegle: [dansk, tysk]
  'Discard Changes': ['Annuller ændringer', 'Änderungen verwerfen'],
  'Discard': ['Gem ikke', 'Verwerfen'],
  'Revert': ['Vend tilbage', 'Letzte Version'],
  'Revert Changes': ['Nulstil ændringer', 'Änderungen zurücksetzen'],
  'Revert To': ['Tilbage til', 'Zurücksetzen auf'],
  'Don’t Save': ['Gem ikke', 'Nicht sichern'],
  'Replace': ['Erstat', 'Ersetzen'],
  'Delete': ['Slet', 'Löschen'],
  'Delete Copy': ['Slet kopi', 'Kopie löschen'],
  'Delete and Quit': ['Slet og slut', 'Löschen und beenden'],
  'Delete Old Versions…': ['Slet gamle versioner…', 'Alte Versionen löschen\u00A0…'],
  'Delete This Version…': ['Slet denne version…', 'Diese Version löschen\u00A0…']
};
check('6a «Annuller ændringer» (AppKit: Discard Changes, dansk) spoerger', menuSerFarlig('Annuller ændringer'));
check('6b «Vend tilbage» (AppKit: knappen Revert, dansk) spoerger', menuSerFarlig('Vend tilbage'));
check('6c «Tilbage til» (AppKit: menuen Revert To, dansk) spoerger', menuSerFarlig('Tilbage til') && menuSerFarlig('Arkiv > Tilbage til > Sidst åbnede'));
check('6d «Letzte Version» (AppKit: knappen Revert, tysk) spoerger', menuSerFarlig('Letzte Version'));
const appkitSlap = Object.entries(APPKIT).flatMap(([en, [da, de]]) => [en, da, de]).filter(n => !menuSerFarlig(n));
check('6e hele AppKit-tabellen spoerger paa engelsk, dansk og tysk', appkitSlap.length === 0,
      appkitSlap.length ? `slap igennem: ${appkitSlap.join(' | ')}` : `${Object.keys(APPKIT).length * 3}/${Object.keys(APPKIT).length * 3}`);
// Kun HELE fraser: de korte ord er Cancel, Back og «sidste».
const fraseLarm = ['Annuller', 'Tilbage', 'Gå tilbage', 'Vend', 'Letzte', 'Version', 'Letzte Änderung', 'Ændringer',
                   'Vis ændringer', 'Gennemse alle versioner…'].filter(menuSerFarlig);
check('6f «Annuller», «Tilbage» og «Letzte» alene spoerger ikke', fraseLarm.length === 0, fraseLarm.join(' | ') || 'alle tavse');
// 6h-6i. ⛔ Delta-review 21/11 (D1, MAALT paa 6f2b5c3): «Vend tilbage», «Tilbage til» og «Letzte Version» fangedes hvor som
//    helst i navnet, saa almindelig navigation spurgte hver gang. Nu kun som HELE navnet eller et helt led i menustien.
//    «Flyt vindue tilbage til Mac» og «Skift tilbage til …» er macOS' egne menupunkter (MenuCommands.loctable).
const navigation = ['Tilbage til forsiden', 'Tilbage til toppen', 'Tilbage til kurven', 'Gå tilbage til login',
                    '« Tilbage til oversigten', 'Tilbage til søgeresultater', 'Vend tilbage senere', 'Vend tilbage til appen',
                    'Letzte Version herunterladen', 'Flyt vindue tilbage til Mac', 'Skift tilbage til “Dansk”',
                    'Hjælp > Tilbage til start', 'Vis > Gå tilbage til forrige side'].filter(menuSerFarlig);
check('6h links og menupunkter der kun INDEHOLDER frasen, spoerger ikke', navigation.length === 0,
      navigation.length ? `spoerger fejlagtigt: ${navigation.join(' | ')}` : 'alle tavse');
const heleFraser = ['Vend tilbage', 'Vend tilbage…', 'VEND TILBAGE', ' Vend tilbage ', 'Vend\u00A0tilbage', 'Vend\u200Btilbage',
                    'Tilbage til', 'Tilbage til...', 'Tilbage til …', 'Letzte Version', 'Letzte Version\u00A0…',
                    'Arkiv > Tilbage til > Sidst gemte', 'Arkiv > Tilbage til… > Sidst åbnede', 'Ablage>Letzte Version'];
const heleSlap = heleFraser.filter(n => !menuSerFarlig(n));
check('6i frasen som HELE navnet eller et helt sti-led spoerger stadig (ogsaa med «…» og de normaliseringer 7 maaler)',
      heleSlap.length === 0, heleSlap.length ? `slap igennem: ${heleSlap.map(x => JSON.stringify(x)).join(' | ')}` : `${heleFraser.length}/${heleFraser.length}`);
// 6j-6m. ⛔ Release-review 25/11 (R4, MAALT paa cf7b99a mod 5.363 titler i denne Macs egne tabeller): D1 slap ogsaa macOS' EGNE
//    «Revert»-kommandoer fri paa dansk - de hedder MERE end frasen («Tilbage til gemt», «Tilbage til original», «Vend tilbage til
//    snapshot…»). De spurgte paa 6f2b5c3. Titlerne er programmernes egne, laest 25/11-2026 paa macOS 26.4.1 (TextEdit, Terminal,
//    Grapher, Billedfremviser, Fotos, Diskvaerktoej, Kontakter, ColorSync, HIToolbox). null = Apple siger kun «Tilbage», «Zurück»,
//    «Abbrechen» eller «Standard», som ingen liste kan skelne fra Back, Cancel og Default (kendt graense, policy.js).
const REVERT_TITLER = {
  // engelsk titel: [dansk, tysk]
  'Revert to Saved': ['Tilbage til gemt', 'Zurück zur letzten Version'],
  'Revert to Saved…': ['Tilbage til gemt…', 'Zurück zur letzten Version …'],
  'Revert to Original': ['Tilbage til original', 'Zurück zum Original'],
  'Revert to Original Label': ['Tilbage til originalt mærke', 'Originalbeschriftung wiederherstellen'],
  'Revert to Original Location': ['Tilbage til oprindelig lokalitet', 'Ursprünglichen Ort wiederherstellen'],
  'Revert to Snapshot…': ['Vend tilbage til snapshot…', 'Auf Schnappschuss zurücksetzen …'],
  'Revert to Last Saved Version': ['Vend tilbage til sidst gemte version', null],
  'Revert to Defaults': ['Tilbage til standarder', 'Auf Standard zurücksetzen'],
  'Revert to default': ['Tilbage til standard', null],
  'Revert': ['Tilbagestil', 'Zurücksetzen']
};
for (const [en, [da, de]] of Object.entries(REVERT_TITLER)) {
  const slap = [en, da, de].filter(n => n && !menuSerFarlig(n));
  check(`6j «${en}» spoerger paa engelsk, dansk${de ? ' og tysk' : ''}: «${da}»${de ? `, «${de}»` : ''}`, slap.length === 0, slap.join(' | '));
}
const revertISti = ['Arkiv > Tilbage til gemt', 'Arkiv > Tilbage til gemt…', 'Billede > Tilbage til original', 'Ablage > Zurück zur letzten Version',
                    'TILBAGE TIL GEMT', 'Tilbage til gemt', 'Tilbage til​ gemt', 'Arkiv>Vend tilbage til snapshot...'].filter(n => !menuSerFarlig(n));
check('6j ...ogsaa som et led i en menusti, og i de normaliseringer 7 maaler', revertISti.length === 0, revertISti.map(x => JSON.stringify(x)).join(' | '));
// Det der kun LIGNER en af titlerne, er et andet navn.
const naesten = ['Tilbage til gemte søgninger', 'Tilbage til gemt kladde', 'Tilbage til originalen', 'Tilbage til standardvisning',
                 'Tilbagestilling', 'Zurück zur letzten Seite', 'Zurück zum Originalbeitrag', 'Gå tilbage til original størrelse'].filter(menuSerFarlig);
check('6k det der kun ligner en af titlerne, spoerger ikke', naesten.length === 0, naesten.join(' | ') || 'alle tavse');
// Apple-menuens Log Out paa dansk: «Log %@ ud…» (AppKit). 'log ud' i den gamle liste finder den ikke, fordi navnet staar imellem.
check('6l Apple-menuens «Log <navn> ud…» (AppKit: Log Out %@…, dansk) spoerger',
      menuSerFarlig('Log Test Bruger ud…') && menuSerFarlig('Log Test Bruger ud') && menuSerFarlig(' > Log Test Bruger ud…'));
const logFri = ['Log ind', 'Log på', 'Log', 'Logbog', 'Vis log', 'Log ind som en anden bruger…'].filter(menuSerFarlig);
check('6l ...«Log ind», «Log på» og «Vis log» spoerger ikke', logFri.length === 0, logFri.join(' | ') || 'alle tavse');
// Genlaesningen R5 1-C (25/11): et login, der ender paa «ud», er ikke Log Out - men et NAVN, der begynder med de bogstaver, er stadig.
const loginFri = ['Log ind for at tjekke ud', 'Log ind og tjek ud', 'Log på for at melde dig ud', 'Log ind for at melde dig ud', 'LOG IND FOR AT TJEKKE UD'].filter(menuSerFarlig);
check('6l ...et login, der ender på «ud», spoerger ikke («Log ind for at tjekke ud» på en dansk betalingsside)', loginFri.length === 0, loginFri.join(' | ') || 'alle tavse');
check('6l ...men et navn, der kun begynder med de bogstaver, er stadig Log Out («Log Indkøb Testkonto ud…», «Log Påske Testkonto ud…»)',
      menuSerFarlig('Log Indkøb Testkonto ud…') && menuSerFarlig('Log Påske Testkonto ud…') && menuSerFarlig('Log Inde Testkonto ud'));
// Tegn i enderne, der hverken er bogstaver eller tal, goer ikke navnet til et andet (R4 3b: «Vend tilbage.» slap fri).
const kanter = ['Vend tilbage.', '"Vend tilbage"', 'Vend tilbage:', '«Tilbage til gemt»', 'Tilbage til ›', '(Letzte Version)'].filter(n => !menuSerFarlig(n));
check('6m «Vend tilbage.», «"Vend tilbage"» og «Tilbage til ›» er stadig HELE navnet', kanter.length === 0, kanter.map(x => JSON.stringify(x)).join(' | '));
// 6o. Genlaesningen R5 1-B (25/11): «Annuller ændring» (Discard Change: AppKits Bindings.loctable og Noter) spoerger som HELE navnet,
//     ikke som et ord inde i et andet navn: Noters «Annuller ændring af rækkefølge på kolonne» er Cancel reorder column.
const annullerSlap = ['Annuller ændring', 'Annuller ændring…', 'Rediger > Annuller ændring', 'ANNULLER ÆNDRING', 'Annuller ændringer'].filter(n => !menuSerFarlig(n));
check('6o «Annuller ændring» (Discard Change) spoerger som hele navnet og som et led i en menusti, ligesom «Annuller ændringer»', annullerSlap.length === 0, annullerSlap.join(' | '));
const annullerFri = ['Annuller ændring af rækkefølge på kolonne', 'Annuller ændring af rækkefølge på række'].filter(menuSerFarlig);
check('6o ...men ikke inde i et længere navn (Noter: Cancel reorder column / row)', annullerFri.length === 0, annullerFri.join(' | ') || 'alle tavse');
// 6n. De samme titler laest fra DENNE Macs programmer: hver titel, hvis engelske tekst er «Revert» eller begynder med «Revert »,
//     skal spoerge paa dansk og tysk - saa en ny titel fra Apple goer proeven roed i stedet for at slippe fri i stilhed.
//     (6g nedenfor laeser kun AppKits to tabeller; disse titler staar i programmernes egne.) Ikke en Mac: sprunget over.
{
  const { execFileSync } = await import('node:child_process');
  const { existsSync, readdirSync, readFileSync, statSync } = await import('node:fs');
  const ROEDDER = ['/System/Applications', '/System/Library/Frameworks/AppKit.framework/Versions/C/Resources',
                   '/System/Library/Frameworks/Carbon.framework/Versions/A/Frameworks/HIToolbox.framework/Versions/A/Resources',
                   '/System/Library/CoreServices/Finder.app'].filter(existsSync);
  if (!ROEDDER.length) {
    console.log('SPRUNGET 6n programmernes tabeller findes ikke her (ikke en Mac)');
  } else {
    const KAN_IKKE = new Set(['Tilbage', 'Zurück', 'Abbrechen', 'Standard']);   // ogsaa Back, Cancel og Default
    const ASCII = Buffer.from('Revert', 'latin1'), UTF16 = Buffer.from('Revert', 'utf16le').swap16();
    const tabeller = [];
    const gaa = (mappe) => {
      let poster; try { poster = readdirSync(mappe, { withFileTypes: true }); } catch { return; }
      for (const p of poster) {
        const sti = join(mappe, p.name);
        if (p.isDirectory()) gaa(sti);
        else if (p.isFile() && p.name.endsWith('.loctable')) {
          try { if (statSync(sti).size > 40_000_000) continue; const b = readFileSync(sti); if (b.includes(ASCII) || b.includes(UTF16)) tabeller.push(sti); } catch { /* ulaeselig: ikke en af vores */ }
        }
      }
    };
    ROEDDER.forEach(gaa);
    const fundet = new Set(), slap = new Set();
    for (const fil of tabeller) {
      let t; try { t = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', fil], { encoding: 'utf8', maxBuffer: 256 << 20 })); } catch { continue; }
      const en = { ...(t.en_GB || {}), ...(t.Base || {}), ...(t.en || {}) };
      for (const [noegle, e] of Object.entries(en)) {
        if (typeof e !== 'string' || e.length > 40 || !/^Revert(?: |…|$)/.test(e)) continue;   // «Reverting …» er statuslinjer, ikke knapper
        for (const sprog of ['da', 'de']) {
          const v = t[sprog]?.[noegle];
          if (typeof v !== 'string' || KAN_IKKE.has(v.trim())) continue;
          fundet.add(`${sprog}:${v}`);
          if (!menuSerFarlig(v)) slap.add(`${e} (${sprog}): «${v}»`);
        }
      }
    }
    // Kalibrering: tabellerne skal faktisk have givet titler, ellers maaler 6n intet.
    check('6n denne Macs egne «Revert»-titler i alle programmer spoerger paa dansk og tysk', slap.size === 0 && fundet.size >= 10,
          slap.size ? `slap igennem: ${[...slap].join(' | ')}` : `${fundet.size} titler fra ${tabeller.length} tabeller`);
  }
}
// 6g. Samme tabel laest fra DENNE Macs AppKit, saa listen maales mod styresystemets egne ord - ogsaa paa en
//     anden macOS-version end den tabellen ovenfor er laest paa. Findes filerne ikke (ikke en Mac), springes den over.
{
  const { execFileSync } = await import('node:child_process');
  const { existsSync } = await import('node:fs');
  const RES = '/System/Library/Frameworks/AppKit.framework/Resources';
  const filer = ['Document.loctable', 'MenuCommands.loctable'].map(f => join(RES, f)).filter(existsSync);
  if (!filer.length) {
    console.log('SPRUNGET 6g AppKits tabeller findes ikke her (ikke en Mac)');
  } else {
    const fundet = [], slap = [];
    for (const fil of filer) {
      let t; try { t = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', fil], { encoding: 'utf8', maxBuffer: 64 << 20 })); } catch { t = null; }
      if (!t?.en) { slap.push(`${fil} kunne ikke laeses`); continue; }
      for (const [noegle, en] of Object.entries(t.en)) {
        if (typeof en !== 'string' || !(en in APPKIT)) continue;
        for (const sprog of ['en', 'da', 'de']) {
          const v = t[sprog]?.[noegle];
          if (typeof v !== 'string') continue;
          fundet.push(v);
          if (!menuSerFarlig(v)) slap.push(`${en} (${sprog}): «${v}»`);
        }
      }
    }
    // Kalibrering: tabellen skal faktisk have givet ordene, ellers maaler 6g intet.
    check('6g denne Macs egne AppKit-ord for de samme knapper spoerger', slap.length === 0 && fundet.length >= 30,
          slap.length ? `slap igennem: ${slap.join(' | ')}` : `${fundet.length} ord fra ${filer.length} tabeller`);
  }
}

// 7. ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F2+F3, MAALT paa 0f4e76e): det samme navn skrevet med faste mellemrum,
//    flere mellemrum, usynlige tegn eller fuld bredde gik igennem. Én raekke pr. normalisering (policy.js navneUdgaver).
const NBSP = '\u00A0', ZWSP = '\u200B';
const former = {
  '7a faste mellemrum (U+00A0, U+202F)': ['Gem' + NBSP + 'ikke', 'Don’t' + NBSP + 'Save', 'Nicht' + NBSP + 'sichern', 'Gem\u202Fikke', 'Annuller' + NBSP + 'ændringer'],
  '7b flere mellemrum og tabulator': ['Gem  ikke', "Don't  Save", 'Nicht \t sichern', 'Vend   tilbage'],
  '7c usynlige tegn inde i et ord fjernes': ['Dis' + ZWSP + 'card', 'Dis\u00ADcard', 'Re\u200Dvert', 'Rep\u2060lace All', 'Gem ik' + ZWSP + 'ke',
                                            'Nicht sich\uFEFFern', 'Letz\u200Cte Version', 'De' + ZWSP + 'lete', 'Sl' + ZWSP + 'et'],
  '7d usynligt tegn som ordgraense bliver et mellemrum': ['Gem' + ZWSP + 'ikke', 'Nicht\u2060sichern', "Don't" + ZWSP + 'Save', 'Discard' + ZWSP + 'All',
                                                         'Vend\u200Ctilbage'],
  '7e fuld bredde': ['ＧＥＭ\u3000ＩＫＫＥ', 'Ｄｏｎ’ｔ Ｓａｖｅ', 'ＮＩＣＨＴ ＳＩＣＨＥＲＮ', 'ＤＩＳＣＡＲＤ', 'ＤＥＬＥＴＥ'],
  '7f apostrof som U+02BC': ['Donʼt Save']
};
for (const [navn, liste] of Object.entries(former)) {
  const slap = liste.filter(n => !menuSerFarlig(n));
  check(`${navn}: alle spoerger`, slap.length === 0, slap.length ? `slap igennem: ${slap.map(x => JSON.stringify(x)).join(' | ')}` : `${liste.length}/${liste.length}`);
}
// 7g. Og de harmloese gaar stadig fri med de samme tricks.
const tricksLarm = ['Gem' + NBSP + 'som…', 'Ｓａｖｅ', 'Annuller' + NBSP, 'Revers' + ZWSP + 'e', 'Com' + ZWSP + 'bine', 'ＣＯＭＢＩＮＥ', 'Tilbage' + NBSP,
                    'Letzte' + NBSP + 'Änderung', 'Sichern  unter…'].filter(menuSerFarlig);
check('7g harmloese navne med de samme tricks gaar fri', tricksLarm.length === 0, tricksLarm.map(x => JSON.stringify(x)).join(' | ') || 'alle tavse');

// 8. ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F4, MAALT paa 0f4e76e): de engelske ord i boejet form og «Do Not Save»
//    gik igennem. En statusknap eller et menupunkt kan hedde «Discarding…» eller «Replace» i datid («Replaced»).
// Delta-review 21/11 (D2): formerne med -s er ude (8d), og «Replaced», «Overwritten» og «Destroyed» spoerger som hele navnet.
const boejet = ['Discarding…', 'Discarded', 'Reverting', 'Reverted', 'Wiping', 'Wiped',
                'Replacing', 'Replaced', 'Overwriting', 'Overwritten', 'Overwrote',
                'Emptying', 'Emptied', 'Purging', 'Purged', 'Destroying', 'Destroyed',
                'Discarding 3 changes…', 'Wiped all data', 'Replaced…', 'Edit > Replaced'];
const boejetSlap = boejet.filter(n => !menuSerFarlig(n));
check('8a de engelske ord i boejet form spoerger (reviewerens liste og resten af boejningen)', boejetSlap.length === 0,
      boejetSlap.length ? `slap igennem: ${boejetSlap.join(' | ')}` : `${boejet.length}/${boejet.length}`);
const doNot = ['Do Not Save', 'DO NOT SAVE', 'Do not save', 'Do' + NBSP + 'Not Save', 'Do  Not' + ZWSP + 'Save', 'Ｄｏ Ｎｏｔ Ｓａｖｅ'];
const doNotSlap = doNot.filter(n => !menuSerFarlig(n));
check('8b «Do Not Save» spoerger, ogsaa med de normaliseringer 7 maaler', doNotSlap.length === 0,
      doNotSlap.length ? `slap igennem: ${doNotSlap.map(x => JSON.stringify(x)).join(' | ')}` : `${doNot.length}/${doNot.length}`);
// Hele ord: samme bogstaver i et andet ord gaar fri, og «Not saved» er en status, ikke en handling.
const boejetLarm = ['Replacement', 'Replacements…', 'Purgatory', 'Reversed', 'Reverse Order', 'Destroyer (film)', 'Wiper',
                    'Emptyset', 'Not saved', 'Do Not Disturb', 'Do Not Show Again', 'Saved', 'Discography'].filter(menuSerFarlig);
check('8c naer-ved-ord til de boejede former gaar fri', boejetLarm.length === 0, boejetLarm.join(' | ') || 'alle tavse');
// 8d. ⛔ Delta-review 21/11 (D2, MAALT paa e28a59c): navneord og statustekst med de boejede former spurgte.
const statusLarm = ['Baby Wipes', 'Add Wet Wipes to cart', 'Replaces part #123', 'Empties return', 'Discards pile',
                    'Destroyed (film)', 'Overwritten by sync', 'Replaced 3 occurrences', 'Wipes', 'Replaces', 'Reverts',
                    'Overwrites', 'Purges', 'Destroys', 'Empties', 'Discards'].filter(menuSerFarlig);
check('8d navneord og statustekst med -s-formerne og «Replaced/Overwritten/Destroyed …» gaar fri', statusLarm.length === 0,
      statusLarm.join(' | ') || 'alle tavse');

console.log(fails.length ? `DUMPET: ${fails.length} tjek` : 'Alle tjek bestået.');
process.exit(fails.length ? 1 : 0);
