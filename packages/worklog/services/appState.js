/** 跨页面传递的临时状态（tab 页无法通过 URL 传参） */

let pendingRecordDraft = null

/** 首页/详情页跳转到新增记录时预填的数据 */
function setRecordDraft(draft) {
  pendingRecordDraft = draft
}

function takeRecordDraft() {
  const d = pendingRecordDraft
  pendingRecordDraft = null
  return d
}

module.exports = {
  setRecordDraft,
  takeRecordDraft
}
