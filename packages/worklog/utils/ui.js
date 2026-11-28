function errText(e) {
  if (!e) return '操作失败'
  let msg = e.message || e.errMsg || String(e)
  msg = msg.replace(/^Error:\s*/, '')
  return msg
}

function toast(title) {
  wx.showToast({ title: title, icon: 'none', duration: 1800 })
}

function toastOk(title) {
  wx.showToast({ title: title, icon: 'success', duration: 1500 })
}

function toastError(e) {
  wx.showToast({ title: errText(e), icon: 'none', duration: 2400 })
}

function loading(title) {
  wx.showLoading({ title: title || '处理中', mask: true })
}

function hideLoading() {
  wx.hideLoading()
}

function confirm(options) {
  const opts = typeof options === 'string' ? { content: options } : (options || {})
  return new Promise(function (resolve) {
    wx.showModal({
      title: opts.title || '确认',
      content: opts.content || '',
      confirmText: opts.confirmText || '确定',
      cancelText: opts.cancelText || '取消',
      confirmColor: opts.confirmColor || '#4F6B7A',
      success: function (res) {
        resolve(!!res.confirm)
      },
      fail: function () {
        resolve(false)
      }
    })
  })
}

function dangerConfirm(title, content, confirmText) {
  return confirm({
    title: title,
    content: content,
    confirmText: confirmText || '确认删除',
    confirmColor: '#C0503F'
  })
}

function actionSheet(itemList) {
  return new Promise(function (resolve) {
    if (typeof wx.showActionSheet !== 'function') {
      // 部分运行环境未实现该 API，退化为取消，避免直接抛错
      resolve(-1)
      return
    }
    wx.showActionSheet({
      itemList: itemList,
      success: function (res) {
        resolve(res.tapIndex)
      },
      fail: function () {
        resolve(-1)
      }
    })
  })
}

/** 统一处理页面级异常 */
function handleError(e) {
  console.error(e)
  toastError(e)
}

module.exports = {
  errText,
  toast,
  toastOk,
  toastError,
  loading,
  hideLoading,
  confirm,
  dangerConfirm,
  actionSheet,
  handleError
}
