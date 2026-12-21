import json, os

DATE = args.get("date", "2026-12-21")
RUN = os.path.join("runs", DATE)
sources = json.load(open(os.path.join(RUN, "sources.json")))

SCHEMA = {
    "type": "array",
    "items": {
        "type": "object",
        "properties": {
            "expr": {"type": "string"},
            "core": {"type": "string"},
            "def": {"type": "string"},
            "quote": {"type": "string"},
            "quote_zh": {"type": "string"},
            "source_label": {"type": "string"},
            "source_url": {"type": "string"},
            "type": {"type": "string", "enum": ["spoken", "written"]},
            "note": {"type": "string"},
            "scene": {"type": "string"},
            "synonyms": {"type": "array", "items": {"type": "string"}},
            "dict_query": {"type": "string"},
        },
        "required": [
            "expr", "core", "def", "quote", "quote_zh", "source_label",
            "source_url", "type", "note", "scene", "synonyms", "dict_query"
        ],
    },
}


def excerpt(cache_id):
    txt = open(os.path.join("cache", f"{cache_id}.txt")).read()
    if len(txt) <= 15000:
        return txt
    return txt[:1200] + "\n...\n" + txt[2500:15000]


batches = [sources[i:i + 3] for i in range(0, len(sources), 3)]


def make_prompt(batch):
    blocks = []
    for s in batch:
        blocks.append(
            f"=== SOURCE ({s['type']}) ===\n"
            f"URL: {s['url']}\n"
            f"NAME: {s['source_hint']}\n"
            f"TEXT:\n{excerpt(s['cache_id'])}\n"
        )
    body = "\n\n".join(blocks)
    return f"""你是英语表达教练。从下面每篇真实语料中各挑选 3 条（共 {len(batch)*3} 条）**C2 近母语级**的高质量英文表达，用于**教学与高级写作/口语**。

严格规则：
1. 级别必须达到 **C2 / 近母语**：优先选高级习语、短语动词、地道搭配、修辞与句式框架（如 so much for X、not so much X as Y、to say nothing of、if anything、for all X、话语标记、书面/口语精准隐喻）。跳过简单的 B1/B2 常用词，尽量不选粗口或网络梗。
2. `quote` 必须**逐字逐字符**从对应 TEXT 中复制一个完整句子（或连续两句，不要过长），绝不改写、绝不删改中间词、绝不拼接、绝不编造。
3. `quote_zh`：给 `quote` 写自然准确的中文翻译（不管是播客还是外刊都要翻译）。
4. `expr`：提炼出的标准英文表达（小写为主，不加标签）；`core`：用于 PlayPhrase 搜索的 2–5 词核心短语；`def`：一句简明英文释义。
5. `source_label`：格式为 `来源名 期号或日期 · 不超过15字中文语境短语`（只用 TEXT 里能看到的信息，没有期号/日期就只写来源名和语境短语，不用书名号）。
6. `note`：最多两句简洁中文，讲清核心语义、修辞色彩或用法细节。
7. `scene`：一句中文，说明在教学、写作或讨论中何时使用。
8. `synonyms`：1–3 个常用英文近义表达（拿不准就给空数组）。
9. `dict_query`：适合去 Cambridge / Oxford / Longman 词典查这个表达的词头或短语（如 `pinch of salt`、`all the more`、`bear out`）。
10. `source_url` 和 `type` 必须与对应 SOURCE 的 URL 和 type 完全一致。

请直接调用 finish 返回 JSON 数组，不需要调用任何文件或搜索工具。

{body}"""


phase("Extract C2 candidates")
results = await parallel(
    list(enumerate(batches)),
    lambda pair: agent(
        make_prompt(pair[1]),
        schema=SCHEMA,
        role=f"Extract batch {pair[0]+1}/{len(batches)}",
        model="flash",
    ),
)

all_items = [it for batch_res in results for it in batch_res]
out_path = os.path.join(RUN, "candidates.json")
json.dump(all_items, open(out_path, "w"), ensure_ascii=False, indent=1)
sp = sum(1 for x in all_items if x["type"] == "spoken")
wr = sum(1 for x in all_items if x["type"] == "written")
log(f"Extracted {len(all_items)} candidates (spoken={sp}, written={wr}) -> {out_path}")
print(json.dumps({"total": len(all_items), "spoken": sp, "written": wr}))
