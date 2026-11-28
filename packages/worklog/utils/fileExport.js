/**
 * 文件交付：把本地生成的文件交给用户
 * 真机/开发者工具：优先「发送给好友」，桌面端退化为「保存到电脑」。
 * 缺少文件系统能力的预览容器：没有真实文件可交付，退化为把文件内容复制到剪贴板。
 */

const adapter = require('../storage/fsAdapter')

const CLIPBOARD_LIMIT = 120 * 1024

function canClipboard() {
  return typeof wx.setClipboardData === 'function'
}

function copyPath(filePath, done) {
  if (!canClipboard()) {
    wx.showModal({
      title: '文件已生成',
      content: '文件位置：\n' + filePath,
      showCancel: false,
      complete: function () {
        if (done) done('path')
      }
    })
    return
  }
  wx.setClipboardData({
    data: filePath,
    success: function () {
      wx.showModal({
        title: '文件已生成',
        content: '文件路径已复制到剪贴板：\n' + filePath + '\n\n可在电脑端微信的「文件传输助手」中接收，或使用真机分享保存。',
        showCancel: false,
        confirmText: '知道了',
        complete: function () {
          if (done) done('path')
        }
      })
    },
    fail: function () {
      wx.showModal({
        title: '文件已生成',
        content: '文件位置：\n' + filePath,
        showCancel: false,
        complete: function () {
          if (done) done('path')
        }
      })
    }
  })
}

/** 无文件系统时：把文件正文复制到剪贴板（仅适用于文本文件） */
function deliverAsText(filePath, fileName, done) {
  let content = ''
  try {
    content = adapter.read(filePath)
  } catch (e) {
    content = ''
  }

  if (typeof content !== 'string') {
    wx.showModal({
      title: '当前环境不支持导出',
      content: 'Excel 文件需要在微信开发者工具或真机中导出。当前预览容器缺少文件系统能力，无法把表格文件交给你。',
      showCancel: false,
      complete: function () {
        if (done) done('failed')
      }
    })
    return
  }

  const text = content

  if (!canClipboard()) {
    wx.showModal({
      title: '导出受限',
      content: '当前运行环境不支持文件导出，请在微信开发者工具或真机中重试。',
      showCancel: false,
      complete: function () {
        if (done) done('failed')
      }
    })
    return
  }

  if (!text) {
    wx.showModal({
      title: '导出未完成',
      content: '当前环境无法读取刚生成的文件，请在微信开发者工具或真机中重试。',
      showCancel: false,
      complete: function () {
        if (done) done('failed')
      }
    })
    return
  }

  if (text.length > CLIPBOARD_LIMIT) {
    wx.showModal({
      title: '内容较大',
      content: '当前预览环境不支持导出文件（缺少文件系统能力），且内容超过剪贴板可承载长度。请在微信开发者工具或真机中导出。',
      showCancel: false,
      complete: function () {
        if (done) done('failed')
      }
    })
    return
  }

  wx.setClipboardData({
    data: text,
    success: function () {
      wx.showModal({
        title: '已复制到剪贴板',
        content: fileName + '\n\n当前预览环境不支持生成可分享的文件，已把文件内容复制到剪贴板，可粘贴保存为同名文件。在开发者工具或真机中可正常导出。',
        showCancel: false,
        confirmText: '知道了',
        complete: function () {
          if (done) done('clipboard')
        }
      })
    },
    fail: function () {
      wx.showModal({
        title: '导出受限',
        content: '当前预览环境不支持文件导出，请在微信开发者工具或真机中重试。',
        showCancel: false,
        complete: function () {
          if (done) done('failed')
        }
      })
    }
  })
}

function saveToDisk(filePath, fileName, done) {
  if (typeof wx.saveFileToDisk !== 'function') {
    copyPath(filePath, done)
    return
  }
  wx.saveFileToDisk({
    filePath: filePath,
    success: function () {
      wx.showToast({ title: '已保存', icon: 'success' })
      if (done) done('disk')
    },
    fail: function () {
      copyPath(filePath, done)
    }
  })
}

/**
 * @param {string} filePath 本地文件路径
 * @param {string} fileName 展示/保存的文件名
 * @param {function} done 结果回调 ('share' | 'disk' | 'path' | 'clipboard' | 'failed')
 */
function deliver(filePath, fileName, done) {
  if (!adapter.isRealFS) {
    deliverAsText(filePath, fileName, done)
    return
  }

  if (typeof wx.shareFileMessage === 'function') {
    wx.shareFileMessage({
      filePath: filePath,
      fileName: fileName,
      success: function () {
        if (done) done('share')
      },
      fail: function (err) {
        const msg = (err && err.errMsg) || ''
        // 用户主动取消时不再打扰
        if (msg.indexOf('cancel') >= 0) {
          if (done) done('cancel')
          return
        }
        saveToDisk(filePath, fileName, done)
      }
    })
    return
  }
  saveToDisk(filePath, fileName, done)
}

module.exports = { deliver, copyPath }
