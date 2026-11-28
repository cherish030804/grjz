/** 导入流程跨页面暂存（避免把大表格塞进 URL） */

let store = null

function setImport(data) {
  store = data
}

function getImport() {
  return store
}

function clearImport() {
  store = null
}

module.exports = { setImport, getImport, clearImport }
