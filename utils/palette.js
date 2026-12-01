// 墨青账簿：全站共用的稳定分类色。
// 分类 / 账户 / 标签按 ID 散列取色，同屏撞色顺延；排序或筛选后颜色不漂移。
// WXML 只消费 tone 序号（1..10），对应 app.wxss / worklog global.wxss 的 .tone-N。

const COLORS = [
  '#2f6d78', '#d87657', '#c99a3c', '#6b75a8', '#6e9a72',
  '#a56889', '#4c8fb5', '#b07a55', '#8a8f75', '#8493a2',
];

function toneFor(id, used) {
  const key = String(id == null ? '' : id);
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const start = (h >>> 0) % COLORS.length;
  for (let i = 0; i < COLORS.length; i++) {
    const tone = ((start + i) % COLORS.length) + 1;
    if (!used[tone]) { used[tone] = true; return tone; }
  }
  return start + 1;
}

function colorOfTone(tone) { return COLORS[tone - 1]; }

// 给一组带 id 的对象补 tone，保留原对象字段不变。
function withTones(list) {
  const used = {};
  return (list || []).map(function (item) {
    return Object.assign({}, item, { tone: toneFor(item.id, used) });
  });
}

module.exports = {
  COLORS: COLORS,
  toneFor: toneFor,
  colorOfTone: colorOfTone,
  withTones: withTones,
};
