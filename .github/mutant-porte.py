#!/usr/bin/env python3
# Mutationsbevis for portene (29/9, B7 - MANDAT: «hver vagt skal kunne blive roed»).
# Hver mutant i mutanter-porte.json bygger én fejl ind i en vagt; dens proeve SKAL
# blive roed. Filen gendannes ALTID fra en kopi taget lige foer - aldrig fra git,
# for filen kan baere ucommittet arbejde (30/9: `git checkout` tog en hel funktion).
#
# ⛔ 0.4.2 r2 (delta-review 21/11, MAALT to gange i reviewerens kopi): filen blev kun gendannet i `finally`. Jobportens
#    noedbremse draebte porten, og en muteret index.js og Budget.swift blev liggende. I et rigtigt arbejdstrae kan saadan
#    en fil ende i en commit eller en udgivelse. Derfor:
#    1. Foer en fil muteres, skrives en MARKOER i .mutant-aktiv/ (gitignored): filens navn, sha256 og en kopi af
#       originalen. Den fjernes foerst, naar filen er gendannet og maalt byte for byte.
#    2. SIGTERM og SIGINT gendanner filen, draeber proeven og stopper porten (exit 128 + signalets nummer).
#    3. Ved start: ligger der en markoer, og filen er IKKE den originale, stopper porten med en besked om hvordan
#       den gendannes. Er filen allerede den originale (draebt foer mutationen eller lige efter gendannelsen),
#       fjernes markoeren, og porten koerer.
#    Kendt graense: SIGKILL kan ikke fanges. Saa bliver mutanten i filen til naeste start, hvor punkt 3 stopper porten.
#    Koerer porten ikke igen i det trae, ses det kun i `git status` - tjek den efter et noedstop.
import hashlib, json, os, shutil, signal, subprocess, sys, tempfile, time
ROD = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROD)
MARK = os.path.join(ROD, '.mutant-aktiv')
MARK_JSON, MARK_ORIG = os.path.join(MARK, 'markoer.json'), os.path.join(MARK, 'original')
sha = lambda b: hashlib.sha256(b).hexdigest()
laes = lambda p: open(p, 'rb').read()


def gammel_mutant():
    """Punkt 3: stop, hvis en tidligere koersel efterlod en muteret fil."""
    if not os.path.exists(MARK):
        return
    try:
        mk = json.load(open(MARK_JSON, encoding='utf-8'))
    except (OSError, ValueError):
        # markoer.json skrives FOER mutationen: mangler den eller er den halv, naaede ingen fil at blive muteret.
        print("mutantporten: en tidligere koersel blev stoppet, foer en fil blev muteret - markoeren fjernes")
        shutil.rmtree(MARK, ignore_errors=True)
        return
    fil, pid = mk.get('fil'), mk.get('pid')
    nu = sha(laes(fil)) if fil and os.path.exists(fil) else None
    lever = False
    if isinstance(pid, int) and pid != os.getpid():
        try:
            os.kill(pid, 0); lever = True
        except ProcessLookupError:
            pass
        except PermissionError:
            lever = True
    if not lever and nu is not None and nu == mk.get('sha256'):
        print(f"mutantporten: en tidligere koersel blev stoppet, men {fil} er den originale - markoeren fjernes")
        shutil.rmtree(MARK, ignore_errors=True)
        return
    hvem = f"en anden mutantport koerer i dette trae (pid {pid})" if lever else \
        f"en tidligere koersel blev stoppet midt i mutanten {mk.get('navn', '?')} (pid {pid}, {mk.get('tid', '?')})"
    print(f"::error::Mutantporten starter ikke: {hvem}, og {fil} er ikke den originale.\n"
          f"  Originalen: {MARK_ORIG}\n"
          f"  Se forskellen: diff -u {MARK_ORIG} {fil}   (eller: git diff -- {fil})\n"
          f"  Gendan: cp {MARK_ORIG} {fil} && rm -r {MARK}\n"
          f"  Er filen rettet i haanden siden, er det nok at fjerne markoeren: rm -r {MARK}\n"
          "  (Et SIGKILL kan ikke fanges, saa porten naaede ikke selv at gendanne filen.)")
    sys.exit(3)


gammel_mutant()

# Den fil der er muteret lige nu, og dens originale bytes. Signalerne blokeres, mens den gendannes, saa et
# signal midt i skrivningen ikke efterlader en halv fil; et ventende signal leveres, naar den er hel.
aktiv = None
SIGNALER = {signal.SIGTERM, signal.SIGINT}


def gendan():
    global aktiv
    if aktiv is None:
        return True
    signal.pthread_sigmask(signal.SIG_BLOCK, SIGNALER)
    try:
        fil, orig = aktiv
        with open(fil, 'wb') as f:
            f.write(orig)
        ok = sha(laes(fil)) == sha(orig)
        if ok:
            shutil.rmtree(MARK, ignore_errors=True)
            aktiv = None
        return ok
    finally:
        signal.pthread_sigmask(signal.SIG_UNBLOCK, SIGNALER)


def stop(signum, _frame):
    # Kun foerste signal taeller. SystemExit loeber gennem `finally`, som gendanner, og subprocess.run
    # draeber den proeve der koerer, foer den slipper undtagelsen videre.
    for s in SIGNALER:
        signal.signal(s, signal.SIG_IGN)
    print(f"mutantporten: signal {signum} - gendanner og stopper", flush=True)
    raise SystemExit(128 + signum)


for s in SIGNALER:
    signal.signal(s, stop)

overlevede, fejl = [], []
MUTANTER = json.load(open('.github/mutanter-porte.json', encoding='utf-8'))
# ⛔ 19/10 (S2b-2, MAALT): en proeve der allerede er ROED uden mutation, faar alle sine mutanter til at se
#    «fanget» ud - S19 var roed, og 8 mutanter blev meldt roede uden at vaere proevet. Hver proeve koeres derfor
#    foerst UMUTERET; er den ikke groen, er dens mutanter ikke bevist.
groen = {}
for proeve in sorted({m['proeve'] for m in MUTANTER}):
    tmp = tempfile.mkdtemp(prefix='cmcp-m-', dir='/tmp')
    try:
        k = subprocess.run(['node', proeve], capture_output=True, text=True, timeout=600, env={**os.environ, 'TMPDIR': tmp + '/'})
        groen[proeve] = k.returncode == 0
    except subprocess.TimeoutExpired:
        groen[proeve] = False; k = None
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    if not groen[proeve]:
        print(f"::error::proeven {proeve} er ROED uden mutation - dens mutanter er ikke bevist")
        # 30/10 (0.4.1-LISTE #4): uden hvorfor kunne ingen se, at baggrund-mus/stop-alle kun var roede her - vis halen.
        ud = ((k.stdout or '') + (k.stderr or '')).splitlines() if k else ['timeout efter 600 s']
        print(f"::group::{proeve} umuteret - de sidste linjer"); print('\n'.join(ud[-40:])); print("::endgroup::")
for m in MUTANTER:
    if not groen.get(m['proeve']):
        fejl.append(f"{m['navn']}: proeven {m['proeve']} er roed uden mutation"); continue
    orig_b = laes(m['fil'])
    orig = orig_b.decode('utf-8')
    par = m.get('par') or [[m['fra'], m['til']]]
    tael = [orig.count(a) for a, _ in par]
    if any(t != 1 for t in tael):
        fejl.append(f"{m['navn']}: ankrene findes {tael} gange"); continue
    muteret = orig
    for a, b in par: muteret = muteret.replace(a, b)
    try:
        # Raekkefoelgen er hele sikringen: `aktiv` (saa et signal gendanner), saa markoeren (saa et SIGKILL ses ved
        # naeste start), og foerst derefter mutationen.
        aktiv = (m['fil'], orig_b)
        os.makedirs(MARK, exist_ok=True)
        with open(MARK_ORIG, 'wb') as f:
            f.write(orig_b)
        with open(MARK_JSON, 'w', encoding='utf-8') as f:
            json.dump({'fil': m['fil'], 'sha256': sha(orig_b), 'navn': m['navn'], 'pid': os.getpid(),
                       'tid': time.strftime('%Y-%m-%d %H:%M:%S')}, f, ensure_ascii=False)
        with open(m['fil'], 'wb') as f:
            f.write(muteret.encode('utf-8'))
        # 11/10 (diskchatten): hver mutant koerer i sin EGEN midlertidige mappe, som fjernes bagefter.
        # Mutanten faar proeven til at dumpe med vilje - og en dumpet proeve efterlod sine mapper:
        # tusindvis pr. port, og disken loeb fuld (Mac'en gik ned 11/10 11.03).
        tmp = tempfile.mkdtemp(prefix='cmcp-m-', dir='/tmp')
        try:
            k = subprocess.run(['node', m['proeve']], capture_output=True, text=True, timeout=600,
                               env={**os.environ, 'TMPDIR': tmp + '/'})
            rc, ud = k.returncode, k.stdout
        except subprocess.TimeoutExpired:
            rc, ud = 'timeout', ''
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
    finally:
        gendannet = gendan()
    if not gendannet:
        fejl.append(f"{m['navn']}: {m['fil']} blev IKKE gendannet - originalen ligger i {MARK_ORIG}"); break
    # ⛔ Runde 1 30/9 (Astra 9): enhver ikke-nul exit talte som «roed» - ogsaa en
    #    prove der crashede for foerste assertion. Roed = rc 1 OG en DUMP-linje.
    # ⛔ Runde 2 (Astra 7): en tilfaeldig ANDEN DUMP-linje var ogsaa «bevis». Nu skal
    #    den prove mutanten er skrevet til (`forventet`), vaere en af de roede.
    doemt = [l for l in ud.splitlines() if l.startswith('DUMP ' + m.get('forventet', ''))]
    if rc == 0:
        overlevede.append(m['navn']); print(f"::error::mutanten {m['navn']} overlevede - {m['proeve']} maaler ikke")
    elif rc == 1 and doemt:
        print(f"mutanten {m['navn']} er roed ({m['proeve']}: {doemt[0][:90]})")
    else:
        fejl.append(f"{m['navn']}: instrumentet svarede ikke (rc={rc}, {len(doemt)} DUMP-linjer) - det er ikke et bevis")
for f in fejl: print(f"::error::{f}")
print(f"{len(overlevede)} overlevede, {len(fejl)} fejl")
sys.exit(1 if overlevede or fejl else 0)
