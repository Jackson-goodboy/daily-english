"""Generate US/UK Neural TTS MP3 files for daily-english expressions via edge-tts.

Usage:
  .venv/bin/python pipeline/tts.py 2026-12-22 --type spoken --limit 10 --voice en-US-AndrewMultilingualNeural
"""
import argparse, asyncio, json, os
import edge_tts

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


async def synth(text, out_path, voice, sem):
    if os.path.exists(out_path) and os.path.getsize(out_path) > 1000:
        return 'cached'
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp = out_path + '.tmp'
    async with sem:
        for attempt in range(3):
            try:
                comm = edge_tts.Communicate(text, voice)
                await comm.save(tmp)
                if os.path.getsize(tmp) > 1000:
                    os.replace(tmp, out_path)
                    await asyncio.sleep(0.2)
                    return 'generated'
            except Exception:
                if os.path.exists(tmp):
                    os.remove(tmp)
                if attempt == 2:
                    raise
                await asyncio.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f'Failed to synthesize {out_path}')


async def run(date, typ, limit, voice):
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

    sem = asyncio.Semaphore(1)
    tasks, meta = [], []
    for it in targets:
        audio = it.setdefault('audio', {})
        for key, text in [
            ('expr', it.get('expr')),
            ('quote', it.get('quote')),
            ('dict', (it.get('dict') or {}).get('en')),
        ]:
            if not text:
                continue
            rel = f"audio/{date}/{it['id']}-{key}.mp3"
            abs_p = os.path.join(ROOT, rel)
            tasks.append(synth(text, abs_p, voice, sem))
            meta.append((audio, key, rel, abs_p))

    results = await asyncio.gather(*tasks)
    gen = sum(1 for r in results if r == 'generated')
    cac = sum(1 for r in results if r == 'cached')
    total_bytes = 0
    for (audio, key, rel, abs_p) in meta:
        sz = os.path.getsize(abs_p) if os.path.exists(abs_p) else 0
        assert sz > 1000, f'Audio too small or missing: {abs_p} ({sz}B)'
        audio[key] = rel
        total_bytes += sz

    json.dump(day, open(day_p, 'w'), ensure_ascii=False, indent=1)
    print(f'TTS OK: items={len(targets)}, files={len(meta)} (generated={gen}, cached={cac}), size={total_bytes/1024/1024:.2f}MB, voice={voice}')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('date')
    ap.add_argument('--type', default='spoken', choices=['spoken', 'written', 'all'])
    ap.add_argument('--limit', type=int, default=10)
    ap.add_argument('--voice', default='en-US-AndrewNeural')
    a = ap.parse_args()
    asyncio.run(run(a.date, a.type, a.limit, a.voice))
