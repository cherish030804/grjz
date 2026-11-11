// 分类排序的纯函数工具：排序策略、拖动命中、数组换位。
// 不依赖 wx，方便在冒烟测试里直接跑。

// auto：最近用过的排前面（原行为）；manual：只用 sort 字段，用户拖过的位置固定不变。
function orderCategories(cats, type, bills, mode) {
  const list = (cats || []).filter(function (c) { return c && c.type === type; });
  if (mode === 'manual') {
    return list.slice().sort(function (a, b) {
      return (a.sort || 0) - (b.sort || 0) || String(a.id).localeCompare(String(b.id));
    });
  }
  const lastUsed = {};
  (bills || []).forEach(function (b) {
    if (!b) return;
    const t = b.time || '';
    if (!lastUsed[b.category_id] || t > lastUsed[b.category_id]) lastUsed[b.category_id] = t;
  });
  return list.slice().sort(function (a, b) {
    const diff = (lastUsed[b.id] || '').localeCompare(lastUsed[a.id] || '');
    return diff || (a.sort || 0) - (b.sort || 0) || String(a.id).localeCompare(String(b.id));
  });
}

// 触摸点落在哪个格子上：取中心点最近的一个，格子之间有间隙时也能命中。
function hitIndex(rects, x, y) {
  let best = -1;
  let bestDist = Infinity;
  (rects || []).forEach(function (r, i) {
    if (!r || typeof r.left !== 'number') return;
    const dx = x - (r.left + (r.width || 0) / 2);
    const dy = y - (r.top + (r.height || 0) / 2);
    const d = dx * dx + dy * dy;
    if (d < bestDist) { bestDist = d; best = i; }
  });
  return best;
}

function moveItem(list, from, to) {
  const out = (list || []).slice();
  if (from < 0 || from >= out.length || to < 0 || to >= out.length || from === to) return out;
  const item = out.splice(from, 1)[0];
  out.splice(to, 0, item);
  return out;
}

// 每个标签最后一次出现在账单里的时间戳（账单 time 是完整的 YYYY-MM-DD HH:mm:ss）。
function tagLastUsed(bills) {
  const last = {};
  (bills || []).forEach(function (b) {
    if (!b) return;
    const stamp = b.time || b.date || '';
    (b.tags || []).forEach(function (id) {
      if (!last[id] || stamp > last[id]) last[id] = stamp;
    });
  });
  return last;
}

// 标签按「最近使用」排：最后一次用到的越新越靠前；都没用过时按次数、创建顺序。
// 纯函数，index / 账单筛选 / 标签管理页共用同一套顺序。
// 支出与收入是两套独立标签，调用方先按 type 过滤再传进来，规则本身两套完全一致。
function orderTags(tags, bills) {
  const last = tagLastUsed(bills);
  return (tags || []).slice().sort(function (a, b) {
    const diff = String(last[b.id] || '').localeCompare(String(last[a.id] || ''));
    return diff
      || (b.use_count || 0) - (a.use_count || 0)
      || (a.sort || 0) - (b.sort || 0)
      || String(a.id).localeCompare(String(b.id));
  });
}

module.exports = { orderCategories, hitIndex, moveItem, tagLastUsed, orderTags };
