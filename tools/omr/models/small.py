"""
Ваги моделі — вчетверо менші у файлі, а рахує вона так само дробовими числами:

  python small.py модель.onnx менша.onnx

Кожна велика таблиця ваг зберігається цілими −127…127 з множником на кожен рядок (чи стовпець — де похибка менша);
Cast і Mul повертають дробові числа, і onnxruntime рахує їх один раз, відкриваючи модель. Тож швидкість і пам'ять ті
самі, а завантажувати треба значно менше. Однорядкові ваги (зсуви, нормування) лишаються як були.
"""
import sys

import numpy as np
import onnx
from onnx import TensorProto, helper, numpy_helper

src, dst = sys.argv[1:3]
model = onnx.load(src)
g = model.graph
nodes, keep = [], []
worst = 0.0
for i in g.initializer:
    w = numpy_helper.to_array(i)
    if i.data_type != TensorProto.FLOAT or w.ndim < 2 or w.size < 1024:
        keep.append(i)
        continue
    best = None
    for axis in (0, 1):
        rest = tuple(k for k in range(w.ndim) if k != axis)
        scale = np.maximum(np.abs(w).max(axis=rest, keepdims=True), 1e-12) / 127
        q = np.clip(np.round(w / scale), -127, 127).astype(np.int8)
        error = float(np.sqrt(np.mean((q * scale - w) ** 2)) / (np.sqrt(np.mean(w**2)) + 1e-12))
        if best is None or error < best[0]:
            best = (error, q, scale.astype(np.float32))
    error, q, scale = best
    worst = max(worst, error)
    keep += [numpy_helper.from_array(q, f"{i.name}/int8"), numpy_helper.from_array(scale, f"{i.name}/scale")]
    nodes += [
        helper.make_node("Cast", [f"{i.name}/int8"], [f"{i.name}/float"], to=TensorProto.FLOAT),
        helper.make_node("Mul", [f"{i.name}/float", f"{i.name}/scale"], [i.name]),
    ]
names = {n.output[0] for n in nodes if n.op_type == "Mul"}
for x in [x for x in g.input if x.name in names]:
    g.input.remove(x)
del g.initializer[:]
g.initializer.extend(keep)
rest = list(g.node)
del g.node[:]
g.node.extend([*nodes, *rest])
onnx.save(model, dst)
print(f"{dst}: таблиць {len(names)}, найбільша похибка {worst:.4f}")
