"""
Декодер homr → той самий декодер, що сам обходить усі знаки нотоносця за один виклик.

  python decoder_loop.py decoder.onnx decoder-loop.onnx

У homr кожен знак — окремий виклик моделі, і щоразу їй передаються й повертаються ключі та значення уваги до картинки
(42 МБ), хоч вони не змінюються. Тут цикл — усередині моделі (ONNX Loop): ключі й значення картинки рахуються раз,
між кроками лишаються тільки вже прочитані знаки. Ваги ті самі, жодна не змінена.

Вхід: context [1, 1280, 512] — від енкодера. Вихід: tokens [знаків, 6] (rhythm, pitch, lift, articulation, slur,
position; останній рядок — кінець) і places [знаків, 2] — місце знака на картинці.

Модель homr — CC BY-SA 4.0 (homr contributors, https://github.com/liebharc/homr); змінена модель — за тією ж ліцензією.
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

MAX_SIGNS = 608  # homr: MAX_SEQ_LEN
BOS, EOS, NONOTE = 1, 2, 0
LAYERS, HEADS, DIM = 8, 8, 64
BRANCHES = ["rhythm", "pitch", "lift", "articulation", "slur"]
INPUT = {"rhythm": "rhythms", "pitch": "pitchs", "lift": "lifts", "articulation": "articulations", "slur": "slurs"}
LOGITS = {"rhythm": "out_rhythms", "pitch": "out_pitchs", "lift": "out_lifts", "articulation": "out_articulations", "slur": "out_slurs", "position": "out_positions"}

src, dst = sys.argv[1:3]
model = onnx.load(src)
g = model.graph
weights = {i.name for i in g.initializer}

# Що залежить лише від картинки — один раз перед циклом; решта — на кожен знак.
once, body = [], []
known = {"context"}
for node in g.node:
    needs = [x for x in node.input if x and x not in weights]
    if all(x in known for x in needs):
        once.append(node)
        known.update(node.output)
    else:
        body.append(node)

extra = [
    numpy_helper.from_array(np.array([1, -1, HEADS, DIM], np.int64), "nota/heads"),
    numpy_helper.from_array(np.array([1], np.int64), "nota/one"),
    numpy_helper.from_array(np.zeros((1, HEADS, 0, DIM), np.float32), "nota/empty"),
    numpy_helper.from_array(np.array(MAX_SIGNS, np.int64), "nota/most"),
    numpy_helper.from_array(np.array(True), "nota/yes"),
    numpy_helper.from_array(np.array(EOS, np.int64), "nota/end"),
    numpy_helper.from_array(np.array([], np.int64), "nota/scalar"),
    *(numpy_helper.from_array(np.array([[BOS if b == "rhythm" else NONOTE]], np.int64), f"nota/start/{b}") for b in BRANCHES),
]

# Увага до картинки: ключі й значення — готові (одразу по головах), нічого не дописується.
fixed = {}
crossed = 0
for node in body:
    if node.op_type != "MultiHeadAttention" or node.input[1] not in known:
        continue
    query, key, value = node.input[:3]
    out, past_key, past_value = node.output
    for name, was in ((key, past_key), (value, past_value)):
        once += [
            helper.make_node("Reshape", [name, "nota/heads"], [f"{name}/split"]),
            helper.make_node("Transpose", [f"{name}/split"], [f"{name}/heads"], perm=[0, 2, 1, 3]),
        ]
        fixed[was] = f"{name}/heads"
    del node.input[:]
    node.input.extend([query, f"{key}/heads", f"{value}/heads"])
    del node.output[:]
    node.output.append(out)
    crossed += 1
assert crossed == LAYERS, crossed
for node in body:
    for i, x in enumerate(node.input):
        if x in fixed:
            node.input[i] = fixed[x]

caches = [i for i in range(LAYERS * 4) if f"cache_out{i}" not in fixed]
assert len(caches) == LAYERS * 2, caches
shape = [1, HEADS, None, DIM]
inputs = [helper.make_tensor_value_info("nota/step", TensorProto.INT64, []), helper.make_tensor_value_info("nota/go", TensorProto.BOOL, [])]
inputs += [helper.make_tensor_value_info(INPUT[b], TensorProto.INT64, [1, 1]) for b in BRANCHES]
inputs += [helper.make_tensor_value_info(f"cache_in{i}", TensorProto.FLOAT, shape) for i in caches]
steps = [helper.make_node("Reshape", ["nota/step", "nota/one"], ["cache_len"])]
steps += body
steps += [helper.make_node("ArgMax", [LOGITS[b]], [f"nota/next/{b}"], axis=-1, keepdims=0) for b in LOGITS]
steps += [
    helper.make_node("Concat", [f"nota/next/{b}" for b in LOGITS], ["nota/signs"], axis=1),
    helper.make_node("Squeeze", ["nota/signs"], ["nota/sign"]),
    helper.make_node("Reshape", ["nota/next/rhythm", "nota/scalar"], ["nota/rhythm"]),
    helper.make_node("Equal", ["nota/rhythm", "nota/end"], ["nota/done"]),
    helper.make_node("Not", ["nota/done"], ["nota/more"]),
]
outputs = [helper.make_tensor_value_info("nota/more", TensorProto.BOOL, [])]
outputs += [helper.make_tensor_value_info(f"nota/next/{b}", TensorProto.INT64, [1, 1]) for b in BRANCHES]
outputs += [helper.make_tensor_value_info(f"cache_out{i}", TensorProto.FLOAT, shape) for i in caches]
outputs += [helper.make_tensor_value_info("nota/sign", TensorProto.INT64, [6]), helper.make_tensor_value_info("attention", TensorProto.FLOAT, [2])]

loop = helper.make_node(
    "Loop",
    ["nota/most", "nota/yes", *(f"nota/start/{b}" for b in BRANCHES), *("nota/empty" for _ in caches)],
    [*(f"nota/last/{b}" for b in BRANCHES), *(f"nota/last/cache{i}" for i in caches), "tokens", "places"],
    body=helper.make_graph(steps, "signs", inputs, outputs),
)
graph = helper.make_graph(
    [*once, loop],
    "homr-decoder-loop",
    [helper.make_tensor_value_info("context", TensorProto.FLOAT, [1, None, HEADS * DIM])],
    [helper.make_tensor_value_info("tokens", TensorProto.INT64, [None, 6]), helper.make_tensor_value_info("places", TensorProto.FLOAT, [None, 2])],
    [*g.initializer, *extra],
)
out = helper.make_model(graph, opset_imports=[o for o in model.opset_import if o.domain in ("", "com.microsoft")], ir_version=model.ir_version)
out.producer_name = "homr decoder with the loop inside, by Nota"
onnx.save(out, dst)
print(f"раз: {len(once)} вузлів, на знак: {len(steps)}")
