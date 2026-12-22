"""Generate US/UK Neural TTS MP3 files for daily-english expressions via edge-tts.

Supports alternating voices (e.g. male + female) and bounded concurrency with retries.

Usage:
  .venv/bin/python pipeline/tts.py 2026-12-22 2026-12-21 --type all --concurrency 2 \
      --voices en-US-AndrewNeural,en-US-AvaNeural --pitch-map "en-US-AvaNeural:+4Hz"
"""
import argparse, asyncio, json, os
import edge_tts

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


async def synth(text, out_path, voice, pitch, sem, force=False):
    if not force and os.path.exists(out_path) and os.path.getsize(out_path) > 1000:
        return 'cached'
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp = out_path + '.tmp'
    async with sem:
        for attempt in range(4):
            try:
                kw = {'pitch': pitch} if pitch else {}
                comm = edge_tts.Communicate(text, voice, **kw)
                await comm.save(tmp)
                if os.path.exists(tmp) and os.path.getsize(tmp) > 1000:
                    os.replace(tmp, out_path)
                    await asyncio.sleep(0.15)
                    return 'generated'
            except Exception as e:
                if os.path.exists(tmp):
                    os.remove(tmp)
                if attempt == 3:
                    raise RuntimeError(f'{out_path} ({voice}): {e}') from e
                await asyncio.sleep(2.0 * (attempt + 1))
    raise RuntimeError(f'Failed to synthesize {out_path}')


async def run_date(date, typ, limit, voices, pitch_map, concurrency, force_odd=False):
    day_p = os.path.join(ROOT, 'days', f'{date}.json')
    day = json.load(open(day_p))
    targets = []
    for b in day.get('batches', []):
        if typ != 'all' and b.get('type') != typ:
            continue
        for it in b.get('items', []):
            targets.append(it)
            if limit and len(targets) >= limit:
                break
        if limit and len(targets) >= limit:
            break

    sem = asyncio.Semaphore(concurrency)
    jobs = []
    for idx, it in enumerate(targets):
        voice = voices[idx % len(voices)]
        pitch = pitch_map.get(voice, '')
        audio = it.setdefault('audio', {})
        force = force_odd and (idx % 2 == 1)
        for key, text in [
            ('expr', it.get('expr')),
            ('quote', it.get('quote')),
            ('dict', (it.get('dict') or {}).get('en')),
        ]:
            if not text:
                continue
            rel = f"audio/{date}/{it['id']}-{key}.mp3"
            abs_p = os.path.join(ROOT, rel)
            jobs.append((audio, key, rel, abs_p, text, voice, pitch, force))

    done = 0
    total = len(jobs)
    gen = cac = 0

    async def worker(j):
        nonlocal done, gen, cac
        audio, key, rel, abs_p, text, voice, pitch, force = j
        r = await synth(text, abs_p, voice, pitch, sem, force=force)
        if r == 'generated': gen += 1
        else: cac += 1
        done += 1
        if done % 50 == 0 or done == total:
            print(f'[{date}] {done}/{total} (gen={gen}, cached={cac})', flush=True)

    await asyncio.gather(*(worker(j) for j in jobs))

    total_bytes = 0
    for audio, key, rel, abs_p, *_ in jobs:
        sz = os.path.getsize(abs_p) if os.path.exists(abs_p) else 0
        assert sz > 1000, f'Audio too small or missing: {abs_p} ({sz}B)'
        audio[key] = rel
        total_bytes += sz

    json.dump(day, open(day_p, 'w'), ensure_ascii=False, indent=1)
    print(f'TTS OK [{date}]: items={len(targets)}, files={total} (gen={gen}, cached={cac}), size={total_bytes/1024/1024:.2f}MB', flush=True)


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('dates', nargs='+')
    ap.add_argument('--type', default='all', choices=['spoken', 'written', 'all'])
    ap.add_argument('--limit', type=int, default=0)
    ap.add_argument('--voices', default='en-US-AndrewNeural,en-US-AvaNeural')
    ap.add_argument('--pitch-map', default='en-US-AvaNeural:+4Hz')
    ap.add_argument('--concurrency', type=int, default=2)
    ap.add_argument('--force-odd', action='store_true')
    a = ap.parse_args()
    voices = [v.strip() for v in a.voices.split(',') if v.strip()]
    pitch_map = {}
    for pair in a.pitch_map.split(','):
        if ':' in pair:
            k, v = pair.split(':', 1)
            pitch_map[k.strip()] = v.strip()
    for dt in a.dates:
        await run_date(dt, a.type, a.limit, voices, pitch_map, a.concurrency, force_odd=a.force_odd)


if __name__ == '__main__':
    asyncio.run(main())
