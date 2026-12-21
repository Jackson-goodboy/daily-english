import json, os

DATE = args.get("date", "2026-12-21")
RUN = os.path.join("runs", DATE)
cands = json.load(open(os.path.join(RUN, "candidates.json")))
dicts = json.load(open(os.path.join(RUN, "dict.json")))

SCHEMA = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {
            "idx": {"type": "integer"},
            "choice_index": {"type": ["integer", "null"]},
            "dict_zh_ai": {"type": "string"},
        },
        "required": ["idx", "choice_index", "dict_zh_ai"],
    },
}

need = []
for i, it in enumerate(cands):
    entries = dicts.get(it.get("dict_query", "")) or []
    if entries:
        need.append((i, it, entries[:15]))

chunks = [need[i:i + 20] for i in range(0, len(need), 20)]


def make_prompt(chunk):
    lines = []
    for i, it, entries in chunk:
        lines.append(f"### ITEM idx={i}\nexpr: {it['expr']}\ndef: {it['def']}\nquery: {it['dict_query']}")
        for j, e in enumerate(entries):
            lines.append(f"  [{j}] ({e['dict']}) hw={e.get('hw','')} | def={e.get('def','')[:80]} | en={e['en']} | zh={e.get('zh','')}")
    body = "\n".join(lines)
    return f"""你是英语词典核对助手。对下面每条 ITEM，从给出的权威词典候选中选出**最贴合 expr 语义且日常实用**的一条例句：

规则：
1. 必须确认候选例句真的对应 `expr` 的意思（不要硬选毫不相干的词义）。如果所有候选都不匹配该表达，设 `choice_index: null`，`dict_zh_ai: ""`。
2. 优先选 `Cambridge` 自带中文（`zh` 非空）的匹配例句；若选中自带中文的例句，`dict_zh_ai` 填空字符串 `""`。
3. 若选中的例句 `zh` 为空（如 Oxford Learner's 或 Longman），必须在 `dict_zh_ai` 中提供准确自然的中文翻译。
4. 只返回给定 `idx` 列表对应的结果，直接调用 finish。

{body}"""


phase("Pick dictionary examples")
res_chunks = await parallel(
    list(enumerate(chunks)),
    lambda pair: agent(
        make_prompt(pair[1]),
        schema=SCHEMA,
        role=f"Pick dict {pair[0]+1}/{len(chunks)}",
        model="flash",
    ),
)

by_idx = {r["idx"]: r for ch in res_chunks for r in ch}
for i, it in enumerate(cands):
    r = by_idx.get(i)
    if r and r["choice_index"] is not None:
        it["dict_choice"] = {"query": it["dict_query"], "index": r["choice_index"]}
        it["dict_zh_ai"] = r.get("dict_zh_ai", "")
    else:
        it["dict_choice"] = None
        it["dict_zh_ai"] = ""

out_path = os.path.join(RUN, "picked.json")
json.dump(cands, open(out_path, "w"), ensure_ascii=False, indent=1)
matched = sum(1 for x in cands if x["dict_choice"] is not None)
log(f"Matched dict examples for {matched}/{len(cands)} candidates -> {out_path}")
print(json.dumps({"total": len(cands), "dict_matched": matched}))
