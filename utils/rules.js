// 本地规则引擎 + 常用模板。纯函数，只做「预填」，不改写用户已确认的值。
// 1.4 A2/A3：把 ocr-parse.js 里写死的商户关键词交还给用户，三条录入入口共用一套规则。
const F = require('./format');

function norm(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
function stamp() { return F.formatStamp(new Date()); }
function rid(prefix) { return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7); }

function makeRule(input) {
  const i = input || {};
  return {
    id: i.id || rid('rule'),
    keyword: String(i.keyword || '').trim().slice(0, 20),
    match: i.match === 'exact' || i.match === 'prefix' ? i.match : 'contains',
    type: i.type === 'income' ? 'income' : 'expense',
    category_id: i.category_id || '',
    account_id: i.account_id || '',
    tag_ids: Array.isArray(i.tag_ids) ? i.tag_ids.slice() : [],
    note_rename: String(i.note_rename || '').trim().slice(0, 30),
    priority: Number(i.priority) || 0,
    enabled: i.enabled === false ? false : true,
    hit_count: Number(i.hit_count) || 0,
    created_at: i.created_at || stamp(),
  };
}

function makeTemplate(input) {
  const i = input || {};
  return {
    id: i.id || rid('tpl'),
    name: String(i.name || '').trim().slice(0, 16),
    type: i.type === 'income' ? 'income' : 'expense',
    amount: Math.max(0, Math.round(Number(i.amount) || 0)),
    category_id: i.category_id || '',
    account_id: i.account_id || '',
    tags: Array.isArray(i.tags) ? i.tags.slice() : [],
    note: String(i.note || '').trim().slice(0, 60),
    use_count: Number(i.use_count) || 0,
    created_at: i.created_at || stamp(),
  };
}

function matches(rule, text, type) {
  if (!rule || rule.enabled === false) return false;
  if (rule.type && rule.type !== type) return false;
  const k = norm(rule.keyword), t = norm(text);
  if (!k || !t) return false;
  if (rule.match === 'exact') return t === k;
  if (rule.match === 'prefix') return t.indexOf(k) === 0;
  return t.indexOf(k) >= 0;
}

// 优先级高的先命中，同优先级按创建顺序；只取第一条，避免多条规则互相打架。
function pickRule(rules, text, type) {
  const sorted = (rules || []).slice().sort(function (a, b) {
    return (Number(b.priority) || 0) - (Number(a.priority) || 0);
  });
  for (let i = 0; i < sorted.length; i++) if (matches(sorted[i], text, type)) return sorted[i];
  return null;
}

/**
 * 规则只填空值：调用方把「用户主动确认过的字段」传进来，其余留空让规则预填。
 * ctx: { categories, accounts, tags }；opts: { allowCategory, allowAccount }
 */
function applyRules(draft, rules, ctx, opts) {
  const o = opts || {}, c = ctx || {};
  const d = Object.assign({}, draft, { tags: (draft.tags || []).slice() });
  const rule = pickRule(rules, d.note, d.type);
  if (!rule) return { draft: d, matched: null };

  const catOk = (c.categories || []).some(function (x) {
    return x.id === rule.category_id && (x.type || 'expense') === d.type;
  });
  const accOk = (c.accounts || []).some(function (x) { return x.id === rule.account_id; });
  const knownTags = {};
  (c.tags || []).forEach(function (t) { knownTags[t.id] = t; });

  if (rule.category_id && catOk && o.allowCategory !== false && !d.category_id) d.category_id = rule.category_id;
  if (rule.account_id && accOk && o.allowAccount !== false && !d.account_id) d.account_id = rule.account_id;
  (rule.tag_ids || []).forEach(function (id) {
    if (knownTags[id] && d.tags.indexOf(id) < 0) d.tags.push(id);
  });
  if (rule.note_rename && !d.note) d.note = rule.note_rename;
  return { draft: d, matched: rule };
}

function bumpHit(rules, id) {
  return (rules || []).map(function (r) {
    return r.id === id ? Object.assign({}, r, { hit_count: (Number(r.hit_count) || 0) + 1 }) : r;
  });
}
function bumpHits(rules, counts) {
  const c = counts || {};
  return (rules || []).map(function (r) {
    return c[r.id] ? Object.assign({}, r, { hit_count: (Number(r.hit_count) || 0) + c[r.id] }) : r;
  });
}
function bumpTemplateUse(templates, id) {
  return (templates || []).map(function (t) {
    return t.id === id ? Object.assign({}, t, { use_count: (Number(t.use_count) || 0) + 1 }) : t;
  });
}

function templateToDraft(t) {
  return {
    type: t.type === 'income' ? 'income' : 'expense',
    amount: Math.round(Number(t.amount) || 0),
    category_id: t.category_id || '',
    account_id: t.account_id || '',
    tags: (t.tags || []).slice(),
    note: t.note || '',
    source: 'template',
  };
}

module.exports = {
  makeRule, makeTemplate, matches, pickRule, applyRules,
  bumpHit, bumpHits, bumpTemplateUse, templateToDraft, rid,
};
